# Video Grab

A Chrome and Safari (Mac and iPhone) extension for personal use that downloads videos and photos. On Instagram, Threads and Facebook reels it adds a download button to the site's own action bar. On any other site, it lists the plain `<video>` tags on the page. Respect each site's terms of use and the rights of whoever posted the content.

## Layout

This is a pnpm monorepo:

| Folder | What's in it |
|---|---|
| `apps/extension` | The extension: `manifest.json`, `src/` and `icons/`. This is the folder Chrome loads. |
| `apps/safari` | The Xcode project with the Mac and iPhone apps, which bundle the files from `apps/extension`. |
| `scripts` | The versioning scripts. |

The extension has no build step: Chrome and Safari use the files as they are. You only need `pnpm install` to cut versions and build the zip. The pnpm version is pinned in `mise.toml`.

## Install

### Chrome

1. Open `chrome://extensions` and turn on Developer mode.
2. Click "Load unpacked" and pick the `apps/extension` folder.
3. After changing the code, click reload on the extension's card and reload the site's tab.

### Safari (Mac)

Safari only loads extensions that ship inside an app. The Xcode project in `apps/safari/` builds that app with the files from `apps/extension`, the same ones Chrome loads.

1. Build with `xcodebuild -project "apps/safari/Video Grab.xcodeproj" -scheme "Video Grab (macOS)" -allowProvisioningUpdates build`, or open the project in Xcode and run it. Signing uses my developer team, `3DXG6N52PS`. To build with your own account, change the team under Signing & Capabilities for each target.
2. Open the built `Video Grab.app` once. It lives in `~/Library/Developer/Xcode/DerivedData/Video_Grab-*/Build/Products/Debug/`. That's how Safari registers the extension.
3. In Safari > Settings > Extensions, turn on Video Grab Extension and allow instagram.com, threads.com and facebook.com.
4. After changing the code, build again and reload the site's tab. The app carries a copy of the files, so reloading the tab alone isn't enough.

### Safari (iPhone)

The same Xcode project has the iPhone app. There, files go to the Photos app, and the Video Grab app asks for that permission the first time it opens.

1. Connect the iPhone to the Mac, turn on Developer Mode on it, and run the `Video Grab (iOS)` scheme in Xcode with the iPhone as the destination. The first time, Xcode registers the device with the developer team.
2. Open the Video Grab app on the iPhone and allow it to add to Photos.
3. In Settings > Apps > Safari > Extensions > Video Grab, turn the extension on and set instagram.com, threads.com and facebook.com to Allow.

To test without the device, run the same scheme on a simulator.

## Versioning

The extension and the Safari apps share one version. Every change worth a new version gets a changeset, created with `pnpm changeset`.

To release:

1. `pnpm version-packages` consumes the changesets, bumps the version in both packages and writes each one's `CHANGELOG.md`. It also copies the version into `manifest.json` and into Xcode's `MARKETING_VERSION`, and adds 1 to `CURRENT_PROJECT_VERSION`.
2. Review the changes and commit them.
3. `pnpm release` creates the `v<version>` tag. Then run `git push --follow-tags`.

`pnpm zip` builds the Chrome extension zip at `apps/extension/dist/video-grab-<version>.zip`.

## Usage

The download button shows up next to like, comment and share, styled like the site's own buttons:

| Where | Button position |
|---|---|
| Instagram: feed, post page and post opened over a profile | after share and its count |
| Instagram: reels | in the right column, before more options |
| Instagram: stories | next to like and share, below the story |
| Threads: feed, profile and post page | at the end of the post's bar |
| Facebook: reels | in the right column, before more options |

It downloads what's on screen in that post. In an Instagram carousel, that's the slide you see. On Threads, the carousel shows several items side by side, and the button downloads every visible one.

On Facebook stories, and when the bar can't be found, a small round button appears in the corner of the video. The Facebook feed has no button.

On any site, the number on the extension's icon shows how many videos it found in the tab. Click the icon to see the list and download. The open story or reel, or the Threads video on screen, appears at the top. Photos aren't in this list.

Files go to the downloads folder with names like `instagram_username_ID.mp4`, `threads_username_ID.jpg` and `facebook_Name_ID.mp4`. In Safari they always go to `~/Downloads`, whatever folder Safari is set to, and they don't show up in its downloads list. On the iPhone they go to the Photos app.

## How it works

On Instagram, Facebook and the Threads feed, the `<video>` plays a `blob:` URL (DASH, with audio and video in separate tracks), so what's in the player can't be downloaded. `page-hook.js` runs in the page's context and reads the JSON the three sites already load: GraphQL responses and the JSON embedded in the HTML. That's where the URLs for the full MP4, with audio included, and for the largest photo live.

| Site | Fields used |
|---|---|
| Instagram and Threads | `video_versions` for video, `image_versions2` for photos |
| Facebook | `browser_native_hd_url`, `browser_native_sd_url`, `progressive_urls` |

To match what's on screen to an item in that JSON:

- On Instagram and Threads, the player keeps the media ID in its React props (`videoFBID`).
- On Facebook reels, the ID is in the `data-video-id` above the `<video>`. On a story, the card has a `data-id` that also appears in the JSON.
- A photo is matched by its file name, which is the same across all its sizes.

To find the action bar, `content.js` looks for 18 to 32 px icons lined up in a row or column, near a photo or video, with no other bar in between. The button is a copy of one of the site's buttons with the icon swapped, so it gets the same size, color and hover effect.

On other sites, `content.js` picks up the `src` of `<video>` tags and `background.js` watches for responses with `Content-Type: video/*`.

Safari doesn't have the extensions downloads API. There, `background.js` sends the URL and file name to the app with `sendNativeMessage`, and `SafariWebExtensionHandler.swift` downloads it with `URLSession` and saves it to `~/Downloads`, adding `(1)`, `(2)` to the name when the file already exists. On the iPhone, the same handler saves to Photos with `PHPhotoLibrary`.

## Limitations

- HLS or DASH streaming outside Instagram and Facebook (YouTube, X) doesn't show up in the list. Downloading it would mean stitching segments and the audio track together.
- The Facebook feed gets no button. There, like, comment and share are wide buttons with text, and the icon search would mistake the header and the video controls for a bar.
- Instagram, Facebook and Threads change their front end without notice. If the button says it couldn't find the video, one of the field names used in `page-hook.js` most likely changed. If the button disappears from a bar, the bar's layout changed.
- CDN URLs expire. If a download fails, reload the page.
- On Threads the list doesn't show the resolution, because its JSON has no width or height.
- In Safari, the video list for other sites only sees `<video>` tags. According to Apple's documentation, Safari doesn't pass response headers to the extension, so videos loaded by a JS player are left out.
- In Safari the ✓ only shows up once the file finishes downloading, so on a large video the button stays unresponsive for a while.

Tested on 11/25/2026 in Chrome for Testing 154: Threads logged out; Instagram and Facebook reels logged in. Facebook stories and the logged-in Threads feed weren't tested in that version. In Safari 27.2 (Mac), only a photo from an Instagram post was tested. On the iPhone simulator (iOS 27.2), only Threads logged out: the photos from a carousel and a video went to Photos.

On 12/02/2026, in Chrome for Testing, logged in to Instagram: feed, post opened over a profile, and reels.

## License

MIT. See the `LICENSE` file.
