import XCTest
@testable import FitnessApp

/// Every call to the coach server: where it goes, how long it may take, what
/// it carries, and what a failure turns into.
final class LocalCoachClientTests: XCTestCase {
    private struct Call {
        /// Method, path and query, as the server sees them.
        let line: String
        let seconds: TimeInterval
        /// Can make the coach think, so a test run must prove it is the offline coach.
        var asksCoach = false
        /// Part of the body the server gets.
        var sends: String?
        let answer: String
        let run: (LocalCoachClient) async throws -> Void

        var path: String { String(line.split(separator: " ")[1].split(separator: "?")[0]) }
    }

    private static let profile = UserProfile(
        name: "Athlete", targetDate: Date(timeIntervalSince1970: 0), weeklySessions: 3, equipment: [.pullUpBar],
        baselinePullUps: 5, baselinePushUps: 20, baselinePlankSeconds: 60
    )
    private static let coachRequest = makeCoachRequest(profile: profile, modelID: "model", logs: [], sessions: [])
    private static let athlete = #""userId":"\#(profile.id.uuidString)""#
    private static let watch = #"{"userId":"athlete","status":"synced","message":"","workouts":[],"pendingDeleteCount":0,"failedDeleteCount":0}"#
    private static let garmin = #"{"ok":true,"loggedIn":true}"#

    private let calls = [
        Call(line: "POST /coach-verdict", seconds: 240, asksCoach: true, sends: athlete,
             answer: #"{"headline":"Good","summary":"","latestChange":"","recommendation":"","shouldUpdatePlan":false,"contextState":"building","safetyFlags":[]}"#) {
            let answer = try await $0.generateVerdict(request: coachRequest)
            XCTAssertEqual(answer.headline, "Good")
        },
        Call(line: "POST /coach-chat", seconds: 180, asksCoach: true, sends: athlete,
             answer: #"{"answer":"Yes","evidence":[],"followUpPrompts":[],"memorySummary":"","contextState":"building","answerKind":"general","usedModel":true,"generatedAt":"2026-06-13T09:30:00.123Z"}"#) {
            let answer = try await $0.sendCoachChat(CoachChatRequest(request: coachRequest, messages: []))
            XCTAssertEqual(answer.answer, "Yes")
        },
        Call(line: "POST /plan/trigger", seconds: 900, asksCoach: true, sends: athlete,
             answer: #"{"userId":"athlete","status":"generated","action":"generated","message":"New plan.","generated":true}"#) {
            let answer = try await $0.triggerAutoPlan(AutoPlanTriggerRequest(source: .manual, reason: "", force: true, timeZone: "UTC", request: coachRequest))
            XCTAssertTrue(answer.generated)
        },
        Call(line: "GET /plan/status?userId=athlete", seconds: 15,
             answer: #"{"userId":"athlete","status":"idle","message":"","timeZone":"UTC"}"#) {
            let answer = try await $0.fetchAutoPlanStatus(userId: "athlete")
            XCTAssertEqual(answer.status, .idle)
        },
        Call(line: "GET /health", seconds: 60, answer: ServerStub.offlineCoach) {
            let answer = try await $0.fetchProxyHealth()
            XCTAssertTrue(answer.isOfflineCoach)
        },
        Call(line: "GET /models", seconds: 60, answer: #"{"defaultModel":"model","models":["model"]}"#) {
            let answer = try await $0.fetchAvailableModels()
            XCTAssertEqual(answer.models, ["model"])
        },
        Call(line: "GET /garmin/status?userId=athlete", seconds: 15, answer: garmin) {
            let answer = try await $0.fetchGarminStatus(userId: "athlete")
            XCTAssertTrue(answer.loggedIn)
        },
        Call(line: "POST /garmin/connect", seconds: 75, sends: #""email":"runner@example.com""#, answer: garmin) {
            let answer = try await $0.connectGarmin(GarminConnectRequest(userId: "athlete", email: "runner@example.com", password: "", mfaCode: nil))
            XCTAssertTrue(answer.loggedIn)
        },
        Call(line: "POST /garmin/disconnect", seconds: 30, sends: #""userId":"athlete""#, answer: garmin) {
            let answer = try await $0.disconnectGarmin(userId: "athlete")
            XCTAssertTrue(answer.ok)
        },
        Call(line: "GET /garmin/snapshot?sinceDays=7&userId=athlete", seconds: 150,
             answer: #"{"status":\#(garmin),"wellness":[],"activities":[]}"#) {
            let answer = try await $0.fetchGarminSnapshot(sinceDays: 7, userId: "athlete")
            XCTAssertTrue(answer.status.ok)
        },
        Call(line: "GET /garmin/sync-status?userId=athlete", seconds: 15, answer: watch) {
            let answer = try await $0.fetchGarminSyncStatus(userId: "athlete")
            XCTAssertEqual(answer.status, .synced)
        },
        Call(line: "POST /garmin/sync-plan", seconds: 120, sends: #""planRevisionId":"plan""#, answer: watch) {
            let answer = try await $0.syncGarminPlan(GarminSyncPlanRequest(userId: "athlete", planRevisionId: "plan", staleWorkoutIds: [], workouts: []))
            XCTAssertEqual(answer.status, .synced)
        },
        Call(line: "POST /garmin/retry-sync", seconds: 120, sends: #""userId":"athlete""#, answer: watch) {
            let answer = try await $0.retryGarminSync(userId: "athlete")
            XCTAssertEqual(answer.status, .synced)
        }
    ]

    private var client: LocalCoachClient!

    override func setUpWithError() throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [ServerStub.self]
        client = try LocalCoachClient(endpointString: "http://127.0.0.1:9/generate-week-plan?old=query", allowsLocalEndpoints: true)
        client.session = URLSession(configuration: config)
        client.appToken = "token"
        ServerStub.reset()
    }

    override func tearDown() {
        client.session.invalidateAndCancel()
        ServerStub.reset()
    }

    func testEveryCallHasItsOwnAddressAndTime() async throws {
        for call in calls {
            ServerStub.reset()
            ServerStub.answers[call.path] = .init(body: call.answer)
            try await call.run(client)

            let (request, body) = try XCTUnwrap(ServerStub.requests.last, call.line)
            let query = request.url?.query.map { "?\($0)" } ?? ""
            XCTAssertEqual("\(request.httpMethod ?? "") \(request.url?.path ?? "")\(query)", call.line)
            XCTAssertEqual(request.timeoutInterval, call.seconds, call.line)
            XCTAssertEqual(request.cachePolicy, .reloadIgnoringLocalCacheData, "\(call.line) must not give an old answer")
            XCTAssertEqual(request.value(forHTTPHeaderField: "X-Lockin-App-Token"), "token", call.line)
            XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), call.sends == nil ? nil : "application/json", call.line)
            XCTAssertEqual(request.value(forHTTPHeaderField: "X-Lockin-Require-Mock"), call.asksCoach ? "1" : nil, call.line)
            XCTAssertEqual(ServerStub.requests.count, call.asksCoach ? 2 : 1, "\(call.line): a test first checks that the coach is offline")
            if let expected = call.sends {
                XCTAssertTrue(body.contains(expected), "\(call.line) sent \(body.prefix(200))")
            } else {
                XCTAssertEqual(body, "", call.line)
            }
        }
    }

    func testAnErrorAnswerCarriesTheMessageOfTheServer() async {
        for call in calls {
            ServerStub.reset()
            ServerStub.answers[call.path] = .init(status: 500, body: #"{"error":"Broken","messages":["First","Second"]}"#)
            let error = await failure(of: call)
            guard case .invalidStatus(500, "Broken\nFirst\nSecond") = error else {
                XCTFail("\(call.line): \(String(describing: error))")
                continue
            }
        }
    }

    func testAnOldServerWithoutTheRouteSaysWhichPartIsMissing() async {
        for call in calls {
            ServerStub.reset()
            ServerStub.answers[call.path] = .init(status: 404, body: "")
            let error = await failure(of: call)
            switch (call.path, error) {
            case ("/coach-chat", .missingCoachChatRoute(let url)?),
                 ("/garmin/status", .missingGarminRoute(let url)?),
                 ("/garmin/connect", .missingGarminRoute(let url)?),
                 ("/garmin/disconnect", .missingGarminRoute(let url)?):
                XCTAssertEqual(url.path, call.path)
            case ("/coach-chat", _), ("/garmin/status", _), ("/garmin/connect", _), ("/garmin/disconnect", _):
                XCTFail("\(call.line): \(String(describing: error))")
            case (_, .invalidStatus(404, nil)?):
                break
            default:
                XCTFail("\(call.line): \(String(describing: error))")
            }
        }
    }

    func testAServerThatCannotBeReachedIsNotABrokenConnection() async {
        for call in calls {
            ServerStub.reset()
            ServerStub.answers[call.path] = .init(failure: URLError(.cannotConnectToHost))
            var error = await failure(of: call)
            if case .proxyUnavailable(let url, _) = error { XCTAssertEqual(url.path, call.path) } else { XCTFail("\(call.line): \(String(describing: error))") }

            ServerStub.answers[call.path] = .init(failure: URLError(.secureConnectionFailed))
            error = await failure(of: call)
            if case .transportFailed(let url, _) = error { XCTAssertEqual(url.path, call.path) } else { XCTFail("\(call.line): \(String(describing: error))") }
        }
    }

    private func failure(of call: Call) async -> CoachClientError? {
        do {
            try await call.run(client)
            return nil
        } catch {
            return error as? CoachClientError
        }
    }
}

/// Stands in for the server: keeps every request and answers per path.
private final class ServerStub: URLProtocol, @unchecked Sendable {
    struct Answer {
        var status = 200
        var body = ""
        var failure: URLError?
    }

    static let offlineCoach = #"{"ok":true,"coachMode":"mock","hasApiKey":false,"defaultModel":"model"}"#
    nonisolated(unsafe) static var answers: [String: Answer] = [:]
    nonisolated(unsafe) static var requests: [(request: URLRequest, body: String)] = []

    static func reset() {
        answers = ["/health": Answer(body: offlineCoach)]
        requests = []
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url, let answer = Self.answers[url.path] else { return }
        Self.requests.append((request, request.httpBodyStream.map(Self.text(from:)) ?? ""))
        if let failure = answer.failure {
            client?.urlProtocol(self, didFailWithError: failure)
            return
        }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: answer.status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(answer.body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    private static func text(from stream: InputStream) -> String {
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4_096)
        while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 {
            data.append(buffer, count: count)
        }
        return String(decoding: data, as: UTF8.self)
    }
}
