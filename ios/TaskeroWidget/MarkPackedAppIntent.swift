import AppIntents
import Foundation
import WidgetKit

struct MarkPackedAppIntent: AppIntent {
    static var title: LocalizedStringResource = "Markér som pakket"
    static var description = IntentDescription("Afkrydser pakkepunktet i Taskero.")

    @Parameter(title: "Handling")
    var actionId: String

    init() {}

    init(actionId: String) {
        self.actionId = actionId
    }

    func perform() async throws -> some IntentResult {
        TaskeroAppGroup.markWidgetItemDone(actionId: actionId)
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}
