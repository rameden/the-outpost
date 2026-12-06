; From tree-sitter-go 0.25.0, queries/tags.scm (MIT; see LICENSE in this folder).
; Changed for Outpost: the doc-comment captures are left out; struct and interface types, vars
; and consts are definitions (upstream captures them without a kind); the package and import
; lines are left out.

(function_declaration
  name: (identifier) @name) @definition.function

(method_declaration
  name: (field_identifier) @name) @definition.method

(call_expression
  function: [
    (identifier) @name
    (parenthesized_expression (identifier) @name)
    (selector_expression field: (field_identifier) @name)
    (parenthesized_expression (selector_expression field: (field_identifier) @name))
  ]) @reference.call

(type_declaration (type_spec name: (type_identifier) @name type: (interface_type)) @definition.interface)

(type_declaration (type_spec name: (type_identifier) @name type: (struct_type)) @definition.class)

(type_spec
  name: (type_identifier) @name) @definition.type

(type_identifier) @name @reference.type

(var_declaration (var_spec name: (identifier) @name) @definition.var)

(const_declaration (const_spec name: (identifier) @name) @definition.constant)
