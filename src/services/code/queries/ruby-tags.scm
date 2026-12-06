; From tree-sitter-ruby 0.23.1, queries/tags.scm (MIT; see LICENSE in this folder).
; Changed for Outpost: the doc-comment captures are left out, and so is the pattern that took
; every bare identifier for a call (it needs local-variable tracking this engine doesn't do);
; constants are referenced instead (the section at the end).

; Method definitions

[
  (method
    name: (_) @name) @definition.method
  (singleton_method
    name: (_) @name) @definition.method
]

(alias
  name: (_) @name) @definition.method

; Class definitions

[
  (class
    name: [
      (constant) @name
      (scope_resolution
        name: (_) @name)
    ]) @definition.class
  (singleton_class
    value: [
      (constant) @name
      (scope_resolution
        name: (_) @name)
    ]) @definition.class
]

; Module definitions

(module
  name: [
    (constant) @name
    (scope_resolution
      name: (_) @name)
  ]) @definition.module

; Calls

(call method: (identifier) @name) @reference.call

; ---- Added for Outpost ----

(constant) @name @reference.class
