import Foundation

public struct WidgetChecklistItem: Codable, Hashable, Identifiable {
    public let id: String
    public let label: String
    public var done: Bool

    public init(id: String, label: String, done: Bool) {
        self.id = id
        self.label = label
        self.done = done
    }
}

public struct WidgetPayload: Codable, Equatable {
    public let headline: String
    public let subline: String
    public let presenceLine: String
    public var pendingCount: Int
    public var items: [WidgetChecklistItem]

    public init(
        headline: String,
        subline: String,
        presenceLine: String,
        pendingCount: Int,
        items: [WidgetChecklistItem]
    ) {
        self.headline = headline
        self.subline = subline
        self.presenceLine = presenceLine
        self.pendingCount = pendingCount
        self.items = items
    }

    public static let placeholder = WidgetPayload(
        headline: "Taskero · Forbered i morgen",
        subline: "Skoletaske + Ro",
        presenceLine: "Åbn appen for Aula-synk",
        pendingCount: 0,
        items: []
    )
}

public struct PendingSharePayload: Codable, Equatable {
    public let uri: String?
    public let mimeType: String?
    public let fileName: String?
    public let text: String?

    public init(uri: String?, mimeType: String?, fileName: String?, text: String?) {
        self.uri = uri
        self.mimeType = mimeType
        self.fileName = fileName
        self.text = text
    }

    public func toJsonDictionary() -> [String: Any] {
        var dict: [String: Any] = [:]
        if let uri { dict["uri"] = uri }
        if let mimeType { dict["mimeType"] = mimeType }
        if let fileName { dict["fileName"] = fileName }
        if let text { dict["text"] = text }
        return dict
    }
}

public enum TaskeroAppGroup {
    public static let appGroupId = "group.dk.taskero.shared"
    private static let widgetPayloadKey = "widget_payload_v1"
    private static let widgetPayloadFileName = "widget_payload_v1.json"
    private static let nativeCheckedKey = "native_checked_ids_v1"
    private static let pendingShareKey = "pending_share_payload_v1"
    private static let ioLock = NSLock()

    public static var sharedDefaults: UserDefaults {
        UserDefaults(suiteName: appGroupId) ?? UserDefaults.standard
    }

    public static func excludeFromBackup(_ url: URL) {
        var target = url
        var rv = URLResourceValues()
        rv.isExcludedFromBackup = true
        try? target.setResourceValues(rv)
    }

    public static var containerURL: URL {
        if let groupUrl = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupId) {
            try? FileManager.default.createDirectory(at: groupUrl, withIntermediateDirectories: true)
            excludeFromBackup(groupUrl)
            return groupUrl
        }
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        let fallback = appSupport.appendingPathComponent("TaskeroAppGroup", isDirectory: true)
        try? FileManager.default.createDirectory(at: fallback, withIntermediateDirectories: true)
        excludeFromBackup(fallback)
        return fallback
    }

    public static var pendingShareDirectory: URL {
        let dir = containerURL.appendingPathComponent("PendingShare", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        excludeFromBackup(dir)
        return dir
    }

    public static func readAtomicText(fileName: String, root: URL? = nil) -> String? {
        ioLock.lock()
        defer { ioLock.unlock() }
        return readAtomicTextLocked(fileName: fileName, root: root)
    }

    public static func writeAtomicText(_ text: String, fileName: String, root: URL? = nil) {
        ioLock.lock()
        defer { ioLock.unlock() }
        writeAtomicTextLocked(text, fileName: fileName, root: root)
    }

    public static func saveWidgetPayload(
        _ payload: WidgetPayload,
        root: URL? = nil,
        defaults: UserDefaults? = nil
    ) {
        ioLock.lock()
        defer { ioLock.unlock() }
        saveWidgetPayloadLocked(payload, root: root, defaults: defaults ?? sharedDefaults)
    }

    public static func loadWidgetPayload(
        root: URL? = nil,
        defaults: UserDefaults? = nil
    ) -> WidgetPayload {
        ioLock.lock()
        defer { ioLock.unlock() }
        return loadWidgetPayloadLocked(root: root, defaults: defaults ?? sharedDefaults) ?? .placeholder
    }

    public static func recordNativeCheckedId(_ actionId: String, defaults: UserDefaults? = nil) {
        let trimmed = actionId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        ioLock.lock()
        defer { ioLock.unlock() }
        recordNativeCheckedIdLocked(trimmed, defaults: defaults ?? sharedDefaults)
    }

    public static func consumeNativeCheckedIds(defaults: UserDefaults? = nil) -> [String] {
        ioLock.lock()
        defer { ioLock.unlock() }
        let defs = defaults ?? sharedDefaults
        let current = defs.stringArray(forKey: nativeCheckedKey) ?? []
        defs.removeObject(forKey: nativeCheckedKey)
        return current
    }

    public static func markWidgetItemDone(
        actionId: String,
        root: URL? = nil,
        defaults: UserDefaults? = nil
    ) {
        let trimmed = actionId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        ioLock.lock()
        defer { ioLock.unlock() }
        let defs = defaults ?? sharedDefaults
        recordNativeCheckedIdLocked(trimmed, defaults: defs)
        guard var payload = loadWidgetPayloadLocked(root: root, defaults: defs) else {
            return
        }
        var updatedItems = payload.items
        for idx in updatedItems.indices where updatedItems[idx].id == trimmed {
            updatedItems[idx].done = true
        }
        payload.items = updatedItems
        payload.pendingCount = updatedItems.filter { !$0.done }.count
        saveWidgetPayloadLocked(payload, root: root, defaults: defs)
    }

    public static func savePendingSharePayload(_ payload: PendingSharePayload) {
        ioLock.lock()
        defer { ioLock.unlock() }
        if let data = try? JSONEncoder().encode(payload) {
            sharedDefaults.set(data, forKey: pendingShareKey)
        }
    }

    public static func consumePendingSharePayload() -> PendingSharePayload? {
        ioLock.lock()
        defer { ioLock.unlock() }
        guard let data = sharedDefaults.data(forKey: pendingShareKey),
              let payload = try? JSONDecoder().decode(PendingSharePayload.self, from: data) else {
            return nil
        }
        sharedDefaults.removeObject(forKey: pendingShareKey)
        return payload
    }

    public static func clearWidgetAndShareState(
        root: URL? = nil,
        defaults: UserDefaults? = nil
    ) {
        ioLock.lock()
        defer { ioLock.unlock() }
        let defs = defaults ?? sharedDefaults
        writeAtomicTextLocked("", fileName: widgetPayloadFileName, root: root)
        defs.removeObject(forKey: widgetPayloadKey)
        defs.removeObject(forKey: nativeCheckedKey)
        defs.removeObject(forKey: pendingShareKey)
        let fm = FileManager.default
        let shareDir = (root ?? containerURL).appendingPathComponent("PendingShare", isDirectory: true)
        if let files = try? fm.contentsOfDirectory(at: shareDir, includingPropertiesForKeys: nil) {
            for f in files { try? fm.removeItem(at: f) }
        }
        if root == nil, let tmpFiles = try? fm.contentsOfDirectory(at: fm.temporaryDirectory, includingPropertiesForKeys: nil) {
            for f in tmpFiles where f.lastPathComponent.hasPrefix("seddel_") && f.lastPathComponent.hasSuffix(".jpg") {
                try? fm.removeItem(at: f)
            }
        }
    }

    private static func readAtomicTextLocked(fileName: String, root: URL?) -> String? {
        let file = (root ?? containerURL).appendingPathComponent(fileName)
        guard FileManager.default.fileExists(atPath: file.path),
              let txt = try? String(contentsOf: file, encoding: .utf8),
              !txt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return nil
        }
        return txt
    }

    private static func writeAtomicTextLocked(_ text: String, fileName: String, root: URL?) {
        let base = root ?? containerURL
        try? FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        excludeFromBackup(base)
        let target = base.appendingPathComponent(fileName)
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            try? FileManager.default.removeItem(at: target)
            return
        }
        let tmp = base.appendingPathComponent("\(fileName).tmp")
        let utf8Data = Data(text.utf8)
        let writeOpts: Data.WritingOptions = [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
        do {
            try utf8Data.write(to: tmp, options: writeOpts)
            excludeFromBackup(tmp)
            if FileManager.default.fileExists(atPath: target.path) {
                _ = try FileManager.default.replaceItemAt(target, withItemAt: tmp)
            } else {
                try FileManager.default.moveItem(at: tmp, to: target)
            }
            excludeFromBackup(target)
        } catch {
            try? FileManager.default.removeItem(at: tmp)
            try? utf8Data.write(to: target, options: writeOpts)
            excludeFromBackup(target)
        }
    }

    private static func saveWidgetPayloadLocked(
        _ payload: WidgetPayload,
        root: URL?,
        defaults: UserDefaults
    ) {
        if let data = try? JSONEncoder().encode(payload),
           let json = String(data: data, encoding: .utf8) {
            writeAtomicTextLocked(json, fileName: widgetPayloadFileName, root: root)
        }
        if defaults.object(forKey: widgetPayloadKey) != nil {
            defaults.removeObject(forKey: widgetPayloadKey)
        }
    }

    private static func loadWidgetPayloadLocked(root: URL?, defaults: UserDefaults) -> WidgetPayload? {
        if let txt = readAtomicTextLocked(fileName: widgetPayloadFileName, root: root),
           let data = txt.data(using: .utf8),
           let decoded = try? JSONDecoder().decode(WidgetPayload.self, from: data) {
            if defaults.object(forKey: widgetPayloadKey) != nil {
                defaults.removeObject(forKey: widgetPayloadKey)
            }
            return decoded
        }
        guard let legacyData = defaults.data(forKey: widgetPayloadKey) else {
            if defaults.object(forKey: widgetPayloadKey) != nil {
                defaults.removeObject(forKey: widgetPayloadKey)
            }
            return nil
        }
        defaults.removeObject(forKey: widgetPayloadKey)
        guard let decoded = try? JSONDecoder().decode(WidgetPayload.self, from: legacyData) else {
            return nil
        }
        saveWidgetPayloadLocked(decoded, root: root, defaults: defaults)
        return decoded
    }

    private static func recordNativeCheckedIdLocked(_ trimmed: String, defaults: UserDefaults) {
        var current = defaults.stringArray(forKey: nativeCheckedKey) ?? []
        if !current.contains(trimmed) {
            current.append(trimmed)
            defaults.set(current, forKey: nativeCheckedKey)
        }
    }
}
