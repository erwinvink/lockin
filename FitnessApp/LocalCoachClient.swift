import Foundation

enum CoachClientError: Error, LocalizedError {
    case offlineCoachRequired
    case invalidURL
    case proxyUnavailable(URL, URLError)
    case transportFailed(URL, URLError)
    case invalidResponse
    case invalidStatus(Int, String?)
    case missingGarminRoute(URL)
    case missingCoachChatRoute(URL)

    var errorDescription: String? {
        switch self {
        case .offlineCoachRequired:
            "Tests require the local offline coach. Start it with ./scripts/dev.sh on your Mac."
        case .invalidURL:
            "The hosted coach proxy URL is invalid. Use https://lockin.elevenfactor.com."
        case .proxyUnavailable(let endpoint, _):
            if LocalCoachClient.isPrivateDevelopmentHost(endpoint.host()?.lowercased() ?? "") {
                """
                The local coach proxy is not reachable at \(endpoint.absoluteString).

                Start it on your Mac with: cd Proxy && npm run dev. On a physical iPhone, use your Mac's LAN IP instead of 127.0.0.1.
                """
            } else {
                """
                The hosted coach proxy is not reachable at \(endpoint.absoluteString).

                Check that the Coolify deployment is healthy, DNS has propagated, and the app domain is set to https://lockin.elevenfactor.com.
                """
            }
        case .transportFailed(let endpoint, let error):
            "The app could not reach the hosted coach proxy at \(endpoint.absoluteString): \(error.localizedDescription)"
        case .invalidResponse:
            "The hosted coach proxy returned a response the app could not read."
        case .invalidStatus(let status, let message):
            if let message, message.contains("OPENAI_API_KEY") {
                """
                The hosted coach proxy is running, but OPENAI_API_KEY is not set.

                Set OPENAI_API_KEY in the Coolify environment variables, then redeploy.
                """
            } else if let message, !message.isEmpty {
                "The hosted coach proxy returned HTTP \(status): \(message)"
            } else {
                "The hosted coach proxy returned HTTP \(status)."
            }
        case .missingGarminRoute(let endpoint):
            """
            The hosted coach proxy is running, but it does not expose \(endpoint.path) yet.

            Redeploy the coach proxy with the Garmin routes, then make sure GARMIN_SERVICE_URL points to the Garmin service.
            """
        case .missingCoachChatRoute(let endpoint):
            if LocalCoachClient.isPrivateDevelopmentHost(endpoint.host()?.lowercased() ?? "") {
                """
                The local coach proxy is reachable at \(endpoint.absoluteString), but it does not expose coach chat yet.

                Restart it from this workspace with: cd Proxy && npm run dev.
                """
            } else {
                """
                The hosted coach proxy is running, but it does not expose \(endpoint.path) yet.

                For a Debug build on your iPhone, rebuild with COACH_PROXY_ENDPOINT set to your Mac's LAN proxy URL. For production, redeploy the hosted proxy with the coach chat route.
                """
            }
        }
    }
}

private extension URLError {
    var isConnectionFailure: Bool {
        switch code {
        case .cannotConnectToHost, .cannotFindHost, .networkConnectionLost, .notConnectedToInternet, .timedOut:
            true
        default:
            false
        }
    }
}

struct LocalCoachClient {
    static let hostedEndpointString = "https://lockin.elevenfactor.com"
    private static let bundledProxyEndpointKey = "CoachProxyEndpoint"
    // The endpoint is configuration, not app state: it is never stored on the
    // device and never shown or editable in the app. Debug Simulator builds
    // talk to the proxy on the developer's machine. A Debug build installed on
    // a physical iPhone can embed COACH_PROXY_ENDPOINT at build time to point
    // to a Mac LAN IP. Release builds (TestFlight, App Store) compile the
    // local path out entirely and stay pinned to the hosted proxy.
    #if DEBUG
    static let defaultEndpointString = resolvedDevelopmentEndpoint()
    static let allowsLocalEndpointsByDefault = true

    static func resolvedDevelopmentEndpoint(
        environment: [String: String] = ProcessInfo.processInfo.environment,
        isSimulator: Bool = isRunningInSimulator,
        bundledEndpoint: String? = Bundle.main.object(forInfoDictionaryKey: bundledProxyEndpointKey) as? String
    ) -> String {
        if let override = validatedDevelopmentEndpoint(environment["COACH_PROXY_ENDPOINT"], isSimulator: isSimulator) {
            return override
        }
        if let bundledEndpoint = validatedDevelopmentEndpoint(bundledEndpoint, isSimulator: isSimulator) {
            return bundledEndpoint
        }
        return isSimulator ? "http://127.0.0.1:8787" : hostedEndpointString
    }
    #else
    static let defaultEndpointString = hostedEndpointString
    static let allowsLocalEndpointsByDefault = false
    #endif
    private static let hostedProxyHost = "lockin.elevenfactor.com"
    #if DEBUG
    private static var isRunningInSimulator: Bool {
        #if targetEnvironment(simulator)
        return true
        #else
        return false
        #endif
    }
    #endif

    var endpoint: URL
    var session: URLSession = .shared
    /// The coach reasons before it plans: a week can take a few minutes, and
    /// longer when it repairs the plan. A plan that finishes after the app
    /// stopped waiting is picked up on the next open.
    static let planningTimeout: TimeInterval = 900
    /// Sent as `X-Lockin-App-Token` when set. The proxy requires it once
    /// LOCKIN_APP_TOKEN is configured there; it comes from the
    /// COACH_PROXY_APP_TOKEN build setting (Debug: also the scheme env var).
    var appToken: String? = Self.configuredAppToken

    static let configuredAppToken: String? = {
        #if DEBUG
        if let override = ProcessInfo.processInfo.environment["COACH_PROXY_APP_TOKEN"]?.trimmingCharacters(in: .whitespacesAndNewlines),
           !override.isEmpty {
            return override
        }
        #endif
        let bundled = (Bundle.main.object(forInfoDictionaryKey: "CoachProxyAppToken") as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return bundled.isEmpty || bundled.hasPrefix("$(") ? nil : bundled
    }()

    func authorized(_ request: URLRequest) -> URLRequest {
        guard let appToken, !appToken.isEmpty else { return request }
        var request = request
        request.setValue(appToken, forHTTPHeaderField: "X-Lockin-App-Token")
        return request
    }

    init(endpointString: String = defaultEndpointString, allowsLocalEndpoints: Bool = allowsLocalEndpointsByDefault) throws {
        guard let endpoint = Self.normalizedEndpoint(from: endpointString, allowsLocalEndpoints: allowsLocalEndpoints) else { throw CoachClientError.invalidURL }
        self.endpoint = endpoint
    }

    // Check the proxy before sending any training data. A stale local server
    // or an endpoint override must not turn a test into paid inference.
    static var isTestRun: Bool {
        #if targetEnvironment(simulator)
        return true
        #else
        return ProcessInfo.processInfo.arguments.contains("UITesting") ||
            ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil
        #endif
    }

    func guardedCoachRequest(_ request: URLRequest) async throws -> URLRequest {
        let local = Self.isPrivateDevelopmentHost(request.url?.host?.lowercased() ?? "")
        guard local || Self.isTestRun else { return authorized(request) }
        guard local else { throw CoachClientError.offlineCoachRequired }
        let health = try await fetchProxyHealth()
        guard health.isOfflineCoach else {
            throw CoachClientError.offlineCoachRequired
        }
        var offline = authorized(request)
        offline.setValue("1", forHTTPHeaderField: "X-Lockin-Require-Mock")
        return offline
    }

    func generateVerdict(request: CoachPlanRequest) async throws -> CoachVerdictResponse {
        try await send("/coach-verdict", body: request, seconds: 240, asksCoach: true)
    }

    func sendCoachChat(_ request: CoachChatRequest) async throws -> CoachChatResponse {
        // Leaves room for the quick answer the proxy falls back to when the model is slow.
        try await send("/coach-chat", body: request, seconds: 180, asksCoach: true, missingRoute: CoachClientError.missingCoachChatRoute)
    }

    func triggerAutoPlan(_ request: AutoPlanTriggerRequest) async throws -> AutoPlanTriggerResponse {
        try await send("/plan/trigger", body: request, seconds: Self.planningTimeout, asksCoach: true)
    }

    func fetchAutoPlanStatus(userId: String) async throws -> AutoPlanStatusResponse {
        try await send("/plan/status", query: ["userId": userId], seconds: 15)
    }

    func fetchProxyHealth() async throws -> CoachProxyHealthResponse {
        try await send("/health")
    }

    func fetchAvailableModels() async throws -> CoachModelsResponse {
        try await send("/models")
    }

    func fetchGarminStatus(userId: String) async throws -> GarminStatusResponse {
        try await send("/garmin/status", query: ["userId": userId], seconds: 15, missingRoute: CoachClientError.missingGarminRoute)
    }

    func connectGarmin(_ request: GarminConnectRequest) async throws -> GarminStatusResponse {
        try await send("/garmin/connect", body: request, seconds: 75, missingRoute: CoachClientError.missingGarminRoute)
    }

    func disconnectGarmin(userId: String) async throws -> GarminStatusResponse {
        try await send("/garmin/disconnect", body: ["userId": userId], seconds: 30, missingRoute: CoachClientError.missingGarminRoute)
    }

    func fetchGarminSnapshot(sinceDays: Int, userId: String) async throws -> GarminSnapshotResponse {
        // The proxy itself takes up to 120 s: a cold sidecar asks Garmin about 29 things in a row.
        try await send("/garmin/snapshot", query: ["sinceDays": "\(sinceDays)", "userId": userId], seconds: 150)
    }

    func fetchGarminSyncStatus(userId: String) async throws -> GarminSyncPlanResponse {
        try await send("/garmin/sync-status", query: ["userId": userId], seconds: 15)
    }

    func syncGarminPlan(_ request: GarminSyncPlanRequest) async throws -> GarminSyncPlanResponse {
        try await send("/garmin/sync-plan", body: request, seconds: 120)
    }

    func retryGarminSync(userId: String) async throws -> GarminSyncPlanResponse {
        try await send("/garmin/retry-sync", body: ["userId": userId], seconds: 120)
    }

    /// One question to the server and its answer; with a body it is a POST.
    /// `asksCoach` is for the calls that can make the coach think, which cost
    /// money on the hosted server.
    private func send<Answer: Decodable>(
        _ path: String,
        query: KeyValuePairs<String, String> = [:],
        body: (any Encodable)? = nil,
        seconds: TimeInterval = 60,
        asksCoach: Bool = false,
        missingRoute: ((URL) -> CoachClientError)? = nil
    ) async throws -> Answer {
        guard var components = URLComponents(url: endpoint, resolvingAgainstBaseURL: false) else { throw CoachClientError.invalidURL }
        components.path = path
        components.queryItems = query.isEmpty ? nil : query.map { URLQueryItem(name: $0.key, value: $0.value) }
        guard let url = components.url else { throw CoachClientError.invalidURL }

        // An answer from the cache would hide that the server changed.
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: seconds)
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder.coachEncoder.encode(body)
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: asksCoach ? guardedCoachRequest(request) : authorized(request))
        } catch let error as URLError {
            throw error.isConnectionFailure ? CoachClientError.proxyUnavailable(url, error) : .transportFailed(url, error)
        }

        guard let http = response as? HTTPURLResponse else { throw CoachClientError.invalidResponse }
        guard (200..<300).contains(http.statusCode) else {
            if http.statusCode == 404, let missingRoute { throw missingRoute(url) }
            throw CoachClientError.invalidStatus(http.statusCode, proxyErrorMessage(from: data))
        }
        return try JSONDecoder.coachDecoder.decode(Answer.self, from: data)
    }

    private static func normalizedEndpoint(from value: String, allowsLocalEndpoints: Bool) -> URL? {
        var rawValue = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !rawValue.isEmpty else { return nil }
        let hadScheme = rawValue.contains("://")
        if !hadScheme {
            rawValue = "https://\(rawValue)"
        }
        guard var components = URLComponents(string: rawValue) else { return nil }
        let scheme = components.scheme?.lowercased()
        let host = components.host?.lowercased() ?? ""

        if host == hostedProxyHost {
            guard scheme == "https" else { return nil }
            components.scheme = "https"
            components.host = hostedProxyHost
        } else if allowsLocalEndpoints, scheme == "http" || scheme == "https", isPrivateDevelopmentHost(host) {
            // Debug-only: a proxy on the developer's own machine (simulator) or LAN (device).
            // A bare "192.168.x.x:8787" gets http, since local dev servers don't serve TLS.
            if !hadScheme {
                components.scheme = "http"
            }
        } else {
            return nil
        }

        // Only the server: every call adds its own path.
        components.path = ""
        components.query = nil
        return components.url
    }

    static func isPrivateDevelopmentHost(_ host: String) -> Bool {
        if host == "localhost" || host == "127.0.0.1" || host == "::1" { return true }
        let octets = host.split(separator: ".").compactMap { Int($0) }
        guard octets.count == 4, octets.allSatisfy({ (0...255).contains($0) }) else { return false }
        if octets[0] == 10 { return true }
        if octets[0] == 192, octets[1] == 168 { return true }
        if octets[0] == 172, (16...31).contains(octets[1]) { return true }
        return false
    }

    private static func isLoopbackEndpoint(_ value: String) -> Bool {
        var rawValue = value.trimmingCharacters(in: .whitespacesAndNewlines)
        if !rawValue.contains("://") {
            rawValue = "http://\(rawValue)"
        }
        guard let host = URLComponents(string: rawValue)?.host?.lowercased() else { return false }
        return host == "localhost" || host == "127.0.0.1" || host == "::1"
    }

    private static func validatedDevelopmentEndpoint(_ value: String?, isSimulator: Bool) -> String? {
        guard let value else { return nil }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !trimmed.contains("$(") else { return nil }
        if !isSimulator, isLoopbackEndpoint(trimmed) {
            return nil
        }
        return trimmed
    }

    private func proxyErrorMessage(from data: Data) -> String? {
        guard !data.isEmpty else { return nil }
        if
            let object = try? JSONSerialization.jsonObject(with: data),
            let dictionary = object as? [String: Any]
        {
            var parts: [String] = []
            if let error = dictionary["error"] as? String {
                parts.append(error)
            } else if
                let error = dictionary["error"] as? [String: Any],
                let message = error["message"] as? String
            {
                parts.append(message)
            }
            if let messages = dictionary["messages"] as? [String], !messages.isEmpty {
                parts.append(messages.joined(separator: "\n"))
            }
            if let contextState = dictionary["contextState"] as? String {
                parts.append("Context state: \(contextState)")
            }
            return parts.isEmpty ? nil : parts.joined(separator: "\n")
        }

        let rawMessage = String(data: data, encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return rawMessage?.isEmpty == false ? rawMessage : nil
    }
}

extension JSONEncoder {
    static var coachEncoder: JSONEncoder {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        return encoder
    }
}

extension JSONDecoder {
    static var coachDecoder: JSONDecoder {
        let decoder = JSONDecoder()
        // Not `.iso8601`: on iOS 17 it rejects fractional seconds, and the
        // proxy's dates come from JavaScript's toISOString() ("...:00.123Z").
        decoder.dateDecodingStrategy = .custom { decoder in
            let container = try decoder.singleValueContainer()
            let value = try container.decode(String.self)
            guard let date = parseCoachDate(value) else {
                throw DecodingError.dataCorruptedError(
                    in: container,
                    debugDescription: "Expected an ISO-8601 date, got \(value)"
                )
            }
            return date
        }
        return decoder
    }
}

/// An ISO-8601 instant with or without fractional seconds.
func parseCoachDate(_ value: String) -> Date? {
    let plain = ISO8601DateFormatter()
    if let date = plain.date(from: value) { return date }
    let fractional = ISO8601DateFormatter()
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return fractional.date(from: value)
}
