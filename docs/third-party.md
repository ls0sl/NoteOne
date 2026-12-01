# Bundled dependencies

This inventory describes components present in the source package. Review the included texts and the exact bundled versions before distribution.

| Area | Components | License or notice location |
| --- | --- | --- |
| Windows host | Microsoft Edge WebView2 loader and managed assemblies | `work/webview2/LICENSE.txt` and `NOTICE.txt` |
| Editor and transfer | Marked, fflate, Mammoth, docx, PptxGenJS, PDF.js | `work/desktop/vendor/marked-LICENSE.md` and `work/desktop/vendor/transfer/licenses/` |
| PDF resources | Adobe CMaps, Liberation and Foxit font resources from PDF.js | License files beside the CMaps and standard fonts |
| Android PDF | html2canvas and PDF-Lib | License files in `work/android/vendor/web/` |
| Android transport | JGit, JGit SSH, JSch, JavaEWAH, SLF4J, Bouncy Castle | JGit and JSch notices within their JARs and `work/android/vendor/licenses/` |

Pillow is installed on the build machine. Git for Windows and the WebView2 Runtime are separate runtime dependencies. Keep third-party notices alongside bundles. Before public redistribution, verify any Android notice links and associated source or license-text obligations against their exact dependencies.
