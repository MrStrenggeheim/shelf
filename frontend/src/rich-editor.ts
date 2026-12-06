import { Editor, Node, nodeInputRule, nodePasteRule, type JSONContent, type AnyExtension } from '@tiptap/core';
import { StarterKit } from '@tiptap/starter-kit';
import { Markdown, MarkdownManager } from '@tiptap/markdown';
import { ListItem, TaskList, TaskItem } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { Image } from '@tiptap/extension-image';
import { cellAround, colCount, findTable, TableMap } from '@tiptap/pm/tables';
import { Undo2, Redo2, Pilcrow, Heading1, Heading2, Heading3, Quote, Bold, Italic, Strikethrough, Code, List, ListOrdered, ListTodo, Table, AlignLeft, AlignCenter, AlignRight } from 'lucide';
import { el, button } from './ui';

// Unsupported Markdown remains an explicit, source-editable block rather than disappearing during serialization.
const PreservedMarkdown = Node.create({
  name: 'preservedMarkdown', group: 'block', atom: true,
  addAttributes: () => ({ raw: { default: '', rendered: false } }),
  parseHTML: () => [],
  renderHTML: ({ node }) => ['div', { class: 'preserved-markdown', contenteditable: 'false' },
    ['span', {}, 'Preserved Markdown · edit in Source'], ['pre', {}, node.attrs.raw]],
  renderMarkdown: node => String(node.attrs?.raw || ''),
});

// Keep authored keys intact when Tiptap serializes edits in the surrounding paragraph.
const citation = /\[@@?[\p{L}\p{N}_][\p{L}\p{N}_.:/-]*\]/u;
const citationAttrs = (match: RegExpMatchArray) => ({ raw: match[0] });
const Citation = Node.create({
  name: 'citation', inline: true, group: 'inline', atom: true,
  addAttributes: () => ({ raw: { default: '', rendered: false } }),
  renderHTML: ({ node }) => ['span', {}, node.attrs.raw],
  renderText: ({ node }) => node.attrs.raw,
  markdownTokenizer: {
    name: 'citation', level: 'inline',
    start: text => text.indexOf('[@'),
    tokenize(text) {
      const match = citation.exec(text);
      if (match?.index !== 0) return;
      // Let Markdown parse a citation-shaped link label with its destination.
      if (['(', '['].includes(text.charAt(match[0].length))) return;
      return { type: 'citation', raw: match[0] };
    },
  },
  parseMarkdown: (token, helpers) => helpers.createNode('citation', { raw: token.raw }),
  renderMarkdown: node => node.attrs?.raw,
  addInputRules() {
    return [nodeInputRule({ type: this.type, find: new RegExp(citation.source + '$', 'u'), getAttributes: citationAttrs })];
  },
  addPasteRules() {
    return [nodePasteRule({ type: this.type, find: new RegExp(citation.source, 'gu'), getAttributes: citationAttrs })];
  },
});

export function createRichEditor(parent: HTMLElement, toolbar: HTMLElement, content: string, onChange: (content: string) => void) {
  const frontmatter = content.match(/^---\r?\n[\s\S]*?\r?\n---[^\S\r\n]*(?:\r?\n|$)(?:\r?\n)*/)?.[0] || '';
  const body = content.slice(frontmatter.length);
  const extensions: AnyExtension[] = [
    StarterKit.configure({ listItem: false, trailingNode: false, link: { openOnClick: false, autolink: false } }),
    ListItem.extend({ content: 'block+' }), TaskList, TaskItem.configure({ nested: true, HTMLAttributes: { 'data-type': 'taskItem' } }),
    TableKit, Image, PreservedMarkdown, Citation, Markdown,
  ];
  const manager = new MarkdownManager({ extensions });
  const tokens = manager.instance.lexer(body);
  const blocks: { nodes: JSONContent[]; raw: string }[] = [];
  for (const token of tokens) {
    if (token.type === 'space') {
      if (blocks.length) blocks.at(-1)!.raw += token.raw;
      continue;
    }
    const supported = ['heading', 'paragraph', 'list', 'taskList', 'blockquote', 'code', 'table', 'hr'].includes(token.type);
    const special = token.type !== 'code' && (/\$|\\[([]|\[\[|\[\^|<\/?[a-z!]|\[[^\]]+\]\s*\[/i.test(token.raw)
      || /^\s*>\s*\[!(?:DEFINITION|THEOREM|EXAMPLE|ALGORITHM|REMARK|PROOF|COLUMNS)\]/im.test(token.raw)
      || (Object.keys(tokens.links).length > 0 && token.raw.includes('[')));
    const parsed = supported && !special ? manager.parse(token.raw.trimEnd()).content || [] : [];
    blocks.push({ nodes: parsed.length ? parsed : [{ type: 'preservedMarkdown', attrs: { raw: token.raw.trimEnd() } }], raw: token.raw });
  }
  let emit = false;
  const editor = new Editor({
    element: parent, extensions, content: { type: 'doc', content: blocks.flatMap(block => block.nodes) },
    editorProps: { attributes: { class: 'prose rich-editor', role: 'textbox', 'aria-label': 'Rich text editor', 'aria-multiline': 'true', spellcheck: 'true' } },
    onUpdate: () => { if (emit) onChange(markdown()); },
    onTransaction: () => { if (emit) syncToolbar(); },
  });
  const original = JSON.stringify(editor.getJSON());
  const originalBlocks = blocks.map(block => ({ ...block, nodes: block.nodes.map(node => editor.schema.nodeFromJSON(node).toJSON()) }));
  function markdown() {
    const doc = editor.getJSON();
    if (JSON.stringify(doc) === original) return content;
    const nodes = doc.content || [];
    const parts: string[] = [];
    for (let index = 0; index < nodes.length;) {
      const block = originalBlocks.find(block => JSON.stringify(block.nodes) === JSON.stringify(nodes.slice(index, index + block.nodes.length)));
      if (block) { parts.push(block.raw); index += block.nodes.length; }
      else { parts.push(manager.serialize({ type: 'doc', content: [nodes[index++]] })); }
    }
    return frontmatter + parts.map(part => part.trimEnd()).join('\n\n') + '\n';
  }
  const items: { node: HTMLButtonElement; active?: () => boolean; enabled?: () => boolean }[] = [];
  const add = (label: string, shape: Parameters<typeof button>[1], run: () => void, active?: () => boolean, enabled?: () => boolean) => {
    const node = button(label, shape, run, 'icon-button');
    node.onmousedown = event => event.preventDefault();
    toolbar.append(node); items.push({ node, active, enabled });
  };
  const divider = () => toolbar.append(el('span', 'toolbar-divider'));
  add('Undo', Undo2, () => editor.chain().focus().undo().run(), undefined, () => editor.can().undo());
  add('Redo', Redo2, () => editor.chain().focus().redo().run(), undefined, () => editor.can().redo());
  divider();
  add('Normal', Pilcrow, () => editor.chain().focus().setParagraph().run(), () => editor.isActive('paragraph'));
  for (const [level, shape] of [[1, Heading1], [2, Heading2], [3, Heading3]] as const)
    add(`Heading ${level}`, shape, () => editor.chain().focus().toggleHeading({ level }).run(), () => editor.isActive('heading', { level }));
  add('Quote', Quote, () => editor.chain().focus().toggleBlockquote().run(), () => editor.isActive('blockquote'));
  divider();
  add('Bold', Bold, () => editor.chain().focus().toggleBold().run(), () => editor.isActive('bold'));
  add('Italic', Italic, () => editor.chain().focus().toggleItalic().run(), () => editor.isActive('italic'));
  add('Strikethrough', Strikethrough, () => editor.chain().focus().toggleStrike().run(), () => editor.isActive('strike'));
  add('Inline code', Code, () => editor.chain().focus().toggleCode().run(), () => editor.isActive('code'));
  divider();
  add('Bullet list', List, () => editor.chain().focus().toggleBulletList().run(), () => editor.isActive('bulletList'));
  add('Numbered list', ListOrdered, () => editor.chain().focus().toggleOrderedList().run(), () => editor.isActive('orderedList'));
  add('Task list', ListTodo, () => editor.chain().focus().toggleTaskList().run(), () => editor.isActive('taskList'));
  divider();
  const tablePicker = el('details', 'pane-menu table-picker');
  const tableTrigger = el('summary'); tableTrigger.setAttribute('aria-label', 'Insert table');
  tableTrigger.title = 'Insert table';
  const tableIcon = button('Insert table', Table, () => {}, 'icon-button').firstElementChild!;
  tableTrigger.append(tableIcon);
  const tableGrid = el('div', 'pane-menu-items table-grid');
  for (let rows = 1; rows <= 5; rows++) for (let cols = 1; cols <= 5; cols++) {
    const cell = button(`Insert ${rows}×${cols} table`, null, () => {
      editor.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run(); tablePicker.open = false;
    });
    cell.replaceChildren(); cell.onmousedown = event => event.preventDefault(); tableGrid.append(cell);
  }
  tablePicker.append(tableTrigger, tableGrid); toolbar.append(tablePicker);
  function alignColumn(align: 'left' | 'center' | 'right') {
    const state = editor.state;
    const cell = cellAround(state.selection.$head), table = findTable(state.selection.$from);
    if (!cell || !table) return;
    const col = colCount(cell), map = TableMap.get(table.node), transaction = state.tr;
    for (const offset of map.cellsInRect({ left: col, right: col + 1, top: 0, bottom: map.height })) {
      const node = table.node.nodeAt(offset)!;
      transaction.setNodeMarkup(table.start + offset, undefined, { ...node.attrs, align });
    }
    editor.view.dispatch(transaction); editor.commands.focus();
  }
  for (const [align, shape] of [['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]] as const)
    add(`Align column ${align}`, shape, () => alignColumn(align), undefined, () => editor.isActive('table'));
  function syncToolbar() {
    items.forEach(({ node, active, enabled }) => {
      node.disabled = enabled ? !enabled() : false;
      if (active) node.setAttribute('aria-pressed', String(active()));
    });
  }
  emit = true; syncToolbar();
  return { destroy: () => editor.destroy(), focus: () => editor.commands.focus(), markdown };
}
