; Outpost's own (MIT, as the rest of this folder): components used in JSX. For JavaScript and TSX,
; whose grammars have JSX (plain TypeScript's doesn't).

(jsx_opening_element name: (identifier) @name) @reference.call
(jsx_self_closing_element name: (identifier) @name) @reference.call
