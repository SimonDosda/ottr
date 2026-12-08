import { StateField, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { splitStatements, statementAt } from "./statements";

const mark = Decoration.mark({ class: "cm-current-statement" });

function decorate(state: EditorState): DecorationSet {
  const { main } = state.selection;
  const sql = state.doc.toString();
  if (!main.empty || splitStatements(sql).length < 2) return Decoration.none;
  const statement = statementAt(sql, main.head);
  return statement ? Decoration.set([mark.range(statement.from, statement.to)]) : Decoration.none;
}

/** Tints the statement ⌘↵ runs, once the script has more than one. */
export const currentStatement = [
  StateField.define<DecorationSet>({
    create: decorate,
    update: (decorations, tr) => (tr.docChanged || tr.selection ? decorate(tr.state) : decorations),
    provide: (field) => EditorView.decorations.from(field),
  }),
  EditorView.theme({
    ".cm-current-statement": {
      backgroundColor: "color-mix(in srgb, var(--color-brand-500) 10%, transparent)",
      borderRadius: "2px",
    },
  }),
];
