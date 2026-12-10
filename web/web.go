package web

import _ "embed"

//go:embed recorder/rrweb-record-2.4.0.min.js
var rrweb string

//go:embed recorder/recorder.js
var recorder string

//go:embed recorder/web-vitals-6.2.3.min.js
var webVitals string

func Recorder() []byte {
	// Use the browser UMD export even on sites with AMD or CommonJS globals.
	return []byte(";(function(module,exports,define){\n" + rrweb + "\n}).call(window);\n" +
		";(function(){\n" + webVitals + "\n" + recorder + "\n})();")
}
