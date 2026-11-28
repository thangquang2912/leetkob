# Vendored tree-sitter grammar

`tree-sitter-cpp.wasm` is copied unmodified from the npm package `tree-sitter-cpp@0.23.4`
(MIT licence). It is vendored instead of installed because that package runs a native
`node-gyp-build` install step and pulls the native `tree-sitter` peer dependency, which the
offline checker image does not need. It is loaded with `web-tree-sitter@0.25.10`.

SHA-256: `174eb0deb75b2ec7881bcacda9f995648d8e683956e5c2267e69ab6dc503fcbf`
