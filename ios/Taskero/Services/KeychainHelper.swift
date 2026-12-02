import Foundation
import Security

public protocol SecretStoreProtocol: AnyObject {
    func get(_ key: String) -> String?
    func set(_ value: String?, forKey key: String)
    func removeAll(keys: [String])
}

public final class InMemorySecretStore: SecretStoreProtocol {
    private let lock = NSLock()
    private var storage: [String: String] = [:]

    public init() {}

    public func get(_ key: String) -> String? {
        lock.lock()
        defer { lock.unlock() }
        return storage[key]
    }

    public func set(_ value: String?, forKey key: String) {
        lock.lock()
        defer { lock.unlock() }
        if let value {
            storage[key] = value
        } else {
            storage.removeValue(forKey: key)
        }
    }

    public func removeAll(keys: [String]) {
        lock.lock()
        defer { lock.unlock() }
        for key in keys {
            storage.removeValue(forKey: key)
        }
    }
}

public final class KeychainSecretStore: SecretStoreProtocol {
    private let service: String
    private let lock = NSLock()
    private let simFallbackPrefix = "sim_kc_"

    public init(service: String = "dk.taskero.app") {
        self.service = service
    }

    public func get(_ key: String) -> String? {
        lock.lock()
        defer { lock.unlock() }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecSuccess, let data = result as? Data {
            return String(data: data, encoding: .utf8)
        }
        #if targetEnvironment(simulator)
        if status == errSecMissingEntitlement || status == errSecItemNotFound {
            return UserDefaults.standard.string(forKey: "\(simFallbackPrefix)\(key)")
        }
        #endif
        return nil
    }

    public func set(_ value: String?, forKey key: String) {
        lock.lock()
        defer { lock.unlock() }
        guard let value else {
            deleteLocked(key)
            return
        }
        let data = Data(value.utf8)
        let match: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key
        ]
        let update: [String: Any] = [kSecValueData as String: data]
        var status = SecItemUpdate(match as CFDictionary, update as CFDictionary)
        if status == errSecItemNotFound {
            var addQuery = match
            addQuery[kSecValueData as String] = data
            addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            status = SecItemAdd(addQuery as CFDictionary, nil)
        }
        #if targetEnvironment(simulator)
        if status == errSecMissingEntitlement {
            UserDefaults.standard.set(value, forKey: "\(simFallbackPrefix)\(key)")
            return
        }
        #endif
        if status == errSecSuccess {
            UserDefaults.standard.removeObject(forKey: "\(simFallbackPrefix)\(key)")
        }
    }

    public func removeAll(keys: [String]) {
        lock.lock()
        defer { lock.unlock() }
        for key in keys {
            deleteLocked(key)
        }
    }

    private func deleteLocked(_ key: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key
        ]
        SecItemDelete(query as CFDictionary)
        UserDefaults.standard.removeObject(forKey: "\(simFallbackPrefix)\(key)")
    }
}
