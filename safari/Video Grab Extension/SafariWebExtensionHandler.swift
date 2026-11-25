import Foundation
import SafariServices

// Safari has no downloads API for extensions, so background.js sends each download
// here with browser.runtime.sendNativeMessage and this saves the file to Downloads.
final class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let message = item?.userInfo?[SFExtensionMessageKey] as? [String: Any]

        guard message?["type"] as? String == "download",
              let address = message?["url"] as? String,
              let url = URL(string: address),
              url.scheme == "https" || url.scheme == "http",
              let filename = message?["filename"] as? String
        else {
            reply(to: context, with: ["error": "Pedido de download inválido"])
            return
        }

        Downloader.save(url, as: filename) { result in
            switch result {
            case .success(let file):
                self.reply(to: context, with: ["file": file.lastPathComponent])
            case .failure(let error):
                self.reply(to: context, with: ["error": error.localizedDescription])
            }
        }
    }

    private func reply(to context: NSExtensionContext, with message: [String: String]) {
        let response = NSExtensionItem()
        response.userInfo = [SFExtensionMessageKey: message]
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }
}

enum Downloader {
    struct HTTPError: LocalizedError {
        let status: Int
        var errorDescription: String? { "O servidor respondeu \(status)" }
    }

    static func save(_ url: URL, as filename: String, completion: @escaping (Result<URL, Error>) -> Void) {
        let task = URLSession.shared.downloadTask(with: url) { temporary, response, error in
            // The temporary file is gone once this closure returns, so it moves right here.
            do {
                if let error { throw error }
                let status = (response as? HTTPURLResponse)?.statusCode ?? 200
                guard (200..<300).contains(status), let temporary else { throw HTTPError(status: status) }
                let destination = freeName(for: filename, in: try downloadsFolder())
                try FileManager.default.moveItem(at: temporary, to: destination)
                completion(.success(destination))
            } catch {
                completion(.failure(error))
            }
        }
        task.resume()
    }

    // Inside the sandbox this is the container's Downloads, a link to ~/Downloads
    // that the downloads-folder entitlement lets the extension write through.
    private static func downloadsFolder() throws -> URL {
        try FileManager.default.url(for: .downloadsDirectory, in: .userDomainMask, appropriateFor: nil, create: false)
            .resolvingSymlinksInPath()
    }

    // Same as Chrome's "uniquify": video.mp4, video (1).mp4, video (2).mp4...
    private static func freeName(for filename: String, in folder: URL) -> URL {
        let safeName = (filename as NSString).lastPathComponent
        let base = (safeName as NSString).deletingPathExtension
        let fileExtension = (safeName as NSString).pathExtension
        var candidate = folder.appendingPathComponent(safeName)
        var copy = 1
        while FileManager.default.fileExists(atPath: candidate.path) {
            let name = fileExtension.isEmpty ? "\(base) (\(copy))" : "\(base) (\(copy)).\(fileExtension)"
            candidate = folder.appendingPathComponent(name)
            copy += 1
        }
        return candidate
    }
}
