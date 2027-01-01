import Foundation

/// What one session does to the athlete's score.
struct ScoreOutcome: Equatable {
    var consistencyDelta: Int
    var penaltyDelta = 0
    var streakDelta: Int
    /// Pain, or feeling very weak: the next work has to get easier.
    var didTriggerDeload = false

    static let missed = ScoreOutcome(consistencyDelta: -12, penaltyDelta: 25, streakDelta: -1)

    static func finished(rpe: Int, painLevel: Int = 0, fatigueLevel: Int) -> ScoreOutcome {
        if painLevel >= 4 || fatigueLevel >= 9 {
            return ScoreOutcome(consistencyDelta: 4, streakDelta: 1, didTriggerDeload: true)
        }
        return ScoreOutcome(consistencyDelta: rpe >= 8 ? 12 : 10, streakDelta: 1)
    }

    /// Some credit for part of the planned distance, without a day on the streak.
    static func partialRun(completionRatio: Double?) -> ScoreOutcome {
        ScoreOutcome(consistencyDelta: (completionRatio ?? 0) >= 0.50 ? 6 : 4, streakDelta: 0)
    }
}

func applyScoreOutcome(_ outcome: ScoreOutcome, to rank: RankState) {
    rank.consistencyScore = max(0, rank.consistencyScore + outcome.consistencyDelta)
    rank.penaltyPoints = max(0, rank.penaltyPoints + outcome.penaltyDelta)
    rank.streak = outcome.streakDelta < 0 ? 0 : rank.streak + outcome.streakDelta
    rank.bestStreak = max(rank.bestStreak, rank.streak)
    rank.updatedAt = Date()
}

/// Undoes a miss that turned out to be trained after all (late Garmin sync,
/// late manual log). The streak on screen comes from the sessions themselves,
/// so it heals on its own.
func refundMissedSessionPenalty(on rank: RankState) {
    rank.penaltyPoints = max(0, rank.penaltyPoints - ScoreOutcome.missed.penaltyDelta)
    rank.consistencyScore = max(0, rank.consistencyScore - ScoreOutcome.missed.consistencyDelta)
}
