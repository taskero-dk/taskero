import SwiftUI
import WidgetKit

struct TaskeroWidgetEntry: TimelineEntry {
    let date: Date
    let payload: WidgetPayload
}

struct TaskeroWidgetProvider: TimelineProvider {
    func placeholder(in context: Context) -> TaskeroWidgetEntry {
        TaskeroWidgetEntry(date: Date(), payload: .placeholder)
    }

    func getSnapshot(in context: Context, completion: @escaping (TaskeroWidgetEntry) -> Void) {
        completion(TaskeroWidgetEntry(date: Date(), payload: TaskeroAppGroup.loadWidgetPayload()))
    }

    private func nextTimelineDate(now: Date = Date()) -> Date {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Europe/Copenhagen") ?? TimeZone(secondsFromGMT: 3600)!
        let comps = cal.dateComponents([.weekday, .hour, .minute], from: now)
        let weekday = comps.weekday ?? 1
        let mins = (comps.hour ?? 0) * 60 + (comps.minute ?? 0)
        let stepMinutes = (weekday != 1 && weekday != 7 && (12 * 60)...(17 * 60 + 45) ~= mins) ? 15 : 30
        return cal.date(byAdding: .minute, value: stepMinutes, to: now) ?? now.addingTimeInterval(TimeInterval(stepMinutes * 60))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TaskeroWidgetEntry>) -> Void) {
        let entry = TaskeroWidgetEntry(date: Date(), payload: TaskeroAppGroup.loadWidgetPayload())
        completion(Timeline(entries: [entry], policy: .after(nextTimelineDate())))
    }
}

struct TaskeroWidgetEntryView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TaskeroWidgetEntry

    private var maxRows: Int {
        family == .systemLarge ? 6 : 3
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .center, spacing: 6) {
                Text(entry.payload.headline)
                    .font(.caption.weight(.heavy))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                Spacer(minLength: 4)
                Text("\(entry.payload.pendingCount)")
                    .font(.caption2.monospaced().weight(.bold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(Color(red: 37 / 255, green: 99 / 255, blue: 235 / 255), in: Capsule())
            }

            Text(entry.payload.presenceLine)
                .font(.caption2)
                .foregroundStyle(.secondary)
                .lineLimit(1)

            if entry.payload.items.isEmpty {
                Spacer(minLength: 2)
                Text(
                    entry.payload.pendingCount == 0 && entry.payload.headline.localizedCaseInsensitiveContains("klaret")
                        ? "Alt klaret ✓"
                        : "Ingen åbne punkter"
                )
                    .font(.caption)
                    .foregroundStyle(.secondary)
                Spacer(minLength: 2)
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(entry.payload.items.prefix(maxRows)) { item in
                        Button(intent: MarkPackedAppIntent(actionId: item.id)) {
                            HStack(spacing: 6) {
                                Image(systemName: item.done ? "checkmark.circle.fill" : "circle")
                                    .font(.caption)
                                    .foregroundStyle(item.done ? Color.green : Color(red: 37 / 255, green: 99 / 255, blue: 235 / 255))
                                Text(item.label)
                                    .font(.caption.weight(.medium))
                                    .strikethrough(item.done)
                                    .foregroundStyle(item.done ? .secondary : .primary)
                                    .lineLimit(1)
                                Spacer(minLength: 0)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .containerBackground(.fill.tertiary, for: .widget)
    }
}

struct TaskeroWidget: Widget {
    let kind = "TaskeroWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: TaskeroWidgetProvider()) { entry in
            TaskeroWidgetEntryView(entry: entry)
        }
        .configurationDisplayName("Taskero — Forbered i morgen")
        .description("Viser dagens status og næste punkter med 1-tryk Pakket ✓ / Set ✓.")
        .supportedFamilies([.systemMedium, .systemLarge])
    }
}

@main
struct TaskeroWidgetBundle: WidgetBundle {
    var body: some Widget {
        TaskeroWidget()
    }
}
