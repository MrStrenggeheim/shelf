import { basicSetup } from 'codemirror';
import { EditorView, keymap } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { markdown } from '@codemirror/lang-markdown';
export function createEditor(
  parent: HTMLElement,
  content: string,
  onChange: (content: string) => void,
  onSave: () => void,
  editable = true,
) {
  return new EditorView({
    parent,
    state: EditorState.create({
      doc: content,
      extensions: [
        basicSetup,
        EditorView.editable.of(editable),
        EditorState.readOnly.of(!editable),
        markdown(),
        EditorView.lineWrapping,
        keymap.of([
          {
            key: 'Mod-s',
            run: () => {
              onSave();
              return true;
            },
          },
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChange(update.state.doc.toString());
        }),
        EditorView.contentAttributes.of({ 'aria-label': 'Markdown source', spellcheck: 'true' }),
        EditorView.theme({
          '&': {
            height: '100%',
            fontSize: '14px',
            background: 'var(--surface)',
            color: 'var(--text)',
          },
          '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.8' },
          '.cm-content': { padding: '24px 12px' },
          '.cm-gutters': {
            background: 'var(--surface)',
            color: 'var(--muted)',
            borderRight: '1px solid var(--line)',
          },
          '.cm-activeLine, .cm-activeLineGutter': { background: 'var(--hover)' },
          '&.cm-focused .cm-cursor': { borderLeftColor: 'var(--text)' },
          '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
            background: 'var(--selection) !important',
          },
        }),
      ],
    }),
  });
}
