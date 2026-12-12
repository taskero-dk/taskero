import Foundation

public struct HoldsportTransportRequest {
    public let url: String
    public let method: String
    public let headers: [String: String]
    public let body: String?

    public init(url: String, method: String, headers: [String: String], body: String? = nil) {
        self.url = url
        self.method = method
        self.headers = headers
        self.body = body
    }
}

public struct HoldsportTransportResponse {
    public let status: Int
    public let body: String
    public let headers: [String: String]

    public init(status: Int, body: String, headers: [String: String] = [:]) {
        self.status = status
        self.body = body
        self.headers = headers
    }
}

public protocol HoldsportTransportProtocol: AnyObject {
    func execute(_ request: HoldsportTransportRequest) throws -> HoldsportTransportResponse
}

private final class HoldsportRedirectBlocker: NSObject, URLSessionTaskDelegate {
    var blockedRedirect = false

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping (URLRequest?) -> Void
    ) {
        blockedRedirect = true
        completionHandler(nil)
    }
}

public final class URLSessionHoldsportTransport: HoldsportTransportProtocol {
    public init() {}

    public func execute(_ request: HoldsportTransportRequest) throws -> HoldsportTransportResponse {
        guard let targetUrl = URL(string: request.url) else {
            throw NSError(domain: "HoldsportBridge", code: 400, userInfo: [NSLocalizedDescriptionKey: "Ugyldig URL"])
        }
        var urlReq = URLRequest(url: targetUrl, timeoutInterval: 20)
        urlReq.httpMethod = request.method
        urlReq.httpShouldHandleCookies = false
        urlReq.cachePolicy = .reloadIgnoringLocalCacheData
        for (k, v) in request.headers {
            urlReq.setValue(v, forHTTPHeaderField: k)
        }
        if let body = request.body, ["POST", "PUT", "DELETE"].contains(request.method) {
            urlReq.httpBody = Data(body.utf8)
        }

        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 15
        config.timeoutIntervalForResource = 20
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCache = nil

        let delegate = HoldsportRedirectBlocker()
        let session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }

        let sem = DispatchSemaphore(value: 0)
        var capturedResponse: HoldsportTransportResponse?
        var capturedError: Error?

        session.dataTask(with: urlReq) { data, response, err in
            defer { sem.signal() }
            if delegate.blockedRedirect {
                capturedResponse = HoldsportTransportResponse(status: 302, body: "", headers: [:])
                return
            }
            if let err {
                capturedError = err
                return
            }
            guard let http = response as? HTTPURLResponse else {
                capturedError = NSError(
                    domain: "HoldsportBridge",
                    code: -1,
                    userInfo: [NSLocalizedDescriptionKey: "Intet HTTP-svar fra Holdsport"]
                )
                return
            }
            var outHeaders: [String: String] = [:]
            for (k, v) in http.allHeaderFields {
                outHeaders[String(describing: k)] = String(describing: v)
            }
            let bodyText = http.statusCode == 304 ? "" : (String(data: data ?? Data(), encoding: .utf8) ?? "")
            capturedResponse = HoldsportTransportResponse(status: http.statusCode, body: bodyText, headers: outHeaders)
        }.resume()

        if sem.wait(timeout: .now() + 25) == .timedOut {
            throw NSError(
                domain: "HoldsportBridge",
                code: NSURLErrorTimedOut,
                userInfo: [NSLocalizedDescriptionKey: "Holdsport svarede ikke i tide"]
            )
        }
        if let capturedError {
            throw capturedError
        }
        guard let capturedResponse else {
            throw NSError(
                domain: "HoldsportBridge",
                code: -1,
                userInfo: [NSLocalizedDescriptionKey: "Netværksfejl mod Holdsport"]
            )
        }
        return capturedResponse
    }
}
