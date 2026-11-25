import Foundation
import SafariServices
#if os(iOS)
import Photos
#endif

// Safari has no downloads API for extensions, so background.js sends each download
// here with browser.runtime.sendNativeMessage. The Mac saves the file to Downloads;
// the iPhone saves it to Photos.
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

        Downloader.save(url, as: (filename as NSString).lastPathComponent) { result in
            switch result {
            case .success(let name):
                self.reply(to: context, with: ["file": name])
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
    struct Failure: LocalizedError {
        let errorDescription: String?
    }

    static func save(_ url: URL, as filename: String, completion: @escaping (Result<String, Error>) -> Void) {
        let task = URLSession.shared.downloadTask(with: url) { temporary, response, error in
            // The temporary file is gone once this closure returns, so it moves right here.
            do {
                if let error { throw error }
                let status = (response as? HTTPURLResponse)?.statusCode ?? 200
                guard (200..<300).contains(status), let temporary else {
                    throw Failure(errorDescription: "O servidor respondeu \(status)")
                }
                try keep(temporary, as: filename, completion: completion)
            } catch {
                completion(.failure(error))
            }
        }
        task.resume()
    }

    #if os(macOS)
    private static func keep(_ temporary: URL, as filename: String, completion: @escaping (Result<String, Error>) -> Void) throws {
        let destination = freeName(for: filename, in: try downloadsFolder())
        try FileManager.default.moveItem(at: temporary, to: destination)
        completion(.success(destination.lastPathComponent))
    }

    // Inside the sandbox this is the container's Downloads, a link to ~/Downloads
    // that the downloads-folder entitlement lets the extension write through.
    private static func downloadsFolder() throws -> URL {
        try FileManager.default.url(for: .downloadsDirectory, in: .userDomainMask, appropriateFor: nil, create: false)
            .resolvingSymlinksInPath()
    }

    // Same as Chrome's "uniquify": video.mp4, video (1).mp4, video (2).mp4...
    private static func freeName(for filename: String, in folder: URL) -> URL {
        let base = (filename as NSString).deletingPathExtension
        let fileExtension = (filename as NSString).pathExtension
        var candidate = folder.appendingPathComponent(filename)
        var copy = 1
        while FileManager.default.fileExists(atPath: candidate.path) {
            let name = fileExtension.isEmpty ? "\(base) (\(copy))" : "\(base) (\(copy)).\(fileExtension)"
            candidate = folder.appendingPathComponent(name)
            copy += 1
        }
        return candidate
    }
    #endif

    #if os(iOS)
    private static let videoExtensions: Set<String> = ["mp4", "mov", "m4v"]

    private static func keep(_ temporary: URL, as filename: String, completion: @escaping (Result<String, Error>) -> Void) throws {
        // Photos reads the type from the file name, and the download's temporary name ends in .tmp.
        let named = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            .appendingPathComponent(filename)
        try FileManager.default.createDirectory(at: named.deletingLastPathComponent(), withIntermediateDirectories: true)
        try FileManager.default.moveItem(at: temporary, to: named)
        let isVideo = videoExtensions.contains(named.pathExtension.lowercased())

        PHPhotoLibrary.shared().performChanges({
            let options = PHAssetResourceCreationOptions()
            options.originalFilename = filename
            options.shouldMoveFile = true
            PHAssetCreationRequest.forAsset().addResource(with: isVideo ? .video : .photo, fileURL: named, options: options)
        }) { saved, error in
            try? FileManager.default.removeItem(at: named.deletingLastPathComponent())
            if saved {
                completion(.success(filename))
            } else if PHPhotoLibrary.authorizationStatus(for: .addOnly) != .authorized {
                completion(.failure(Failure(errorDescription: "Sem permissão para salvar no Fotos. Abra o app Video Grab e permita.")))
            } else {
                completion(.failure(error ?? Failure(errorDescription: "O Fotos recusou o arquivo")))
            }
        }
    }
    #endif
}
