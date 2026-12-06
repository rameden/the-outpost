; From tree-sitter-typescript 0.23.2, queries/tags.scm (MIT; see LICENSE in this folder).
; Changed for Outpost: the section at the end is added. Used with javascript-tags.scm, as upstream does.

(function_signature
  name: (identifier) @name) @definition.function

(method_signature
  name: (property_identifier) @name) @definition.method

(abstract_method_signature
  name: (property_identifier) @name) @definition.method

(abstract_class_declaration
  name: (type_identifier) @name) @definition.class

(module
  name: (identifier) @name) @definition.module

(interface_declaration
  name: (type_identifier) @name) @definition.interface

(type_annotation
  (type_identifier) @name) @reference.type

(new_expression
  constructor: (identifier) @name) @reference.class

; ---- Added for Outpost ----

(type_alias_declaration name: (type_identifier) @name) @definition.type
(enum_declaration name: (identifier) @name) @definition.enum
(internal_module name: (identifier) @name) @definition.module

; Every use of a type by name: generics, extends and implements, not only annotations.
(type_identifier) @name @reference.type
