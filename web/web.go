package web

import _ "embed"

//go:embed recorder/rrweb-record-2.4.0.min.js
var rrweb string

//go:embed recorder/recorder.js
var recorder string

func Recorder() []byte {
	// Use the browser UMD export even on sites with AMD or CommonJS globals.
	return []byte(";(function(module,exports,define){\n" + rrweb + "\n}).call(window);\n" + recorder)
}
