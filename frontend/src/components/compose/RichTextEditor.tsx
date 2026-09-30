'use client';

import Placeholder from '@tiptap/extension-placeholder';
import TextAlign from '@tiptap/extension-text-align';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Italic,
  List,
  ListOrdered,
  Quote,
  Redo2,
  Strikethrough,
  Type,
  Underline as UnderlineIcon,
  Undo2,
  type LucideIcon,
} from 'lucide-react';

function Tool({ icon: Icon, label, active, disabled, onClick }: { icon: LucideIcon; label: string; active?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      // Keep the editor's selection: a mousedown on the button would blur it.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={`inline-flex size-8 items-center justify-center rounded-md transition-colors disabled:opacity-40 ${
        active ? 'bg-white text-ink shadow-sm' : 'text-muted hover:bg-white hover:text-ink'
      }`}
    >
      <Icon className="size-4" aria-hidden="true" />
    </button>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      heading: e.isActive('heading', { level: 2 }),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      quote: e.isActive('blockquote'),
      center: e.isActive({ textAlign: 'center' }),
      right: e.isActive({ textAlign: 'right' }),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const chain = () => editor.chain().focus();
  const divider = <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />;

  return (
    <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5 rounded-lg bg-subtle px-1.5 py-1">
      <Tool icon={Undo2} label="Undo" disabled={!s.canUndo} onClick={() => chain().undo().run()} />
      <Tool icon={Redo2} label="Redo" disabled={!s.canRedo} onClick={() => chain().redo().run()} />
      {divider}
      <Tool icon={Type} label="Heading" active={s.heading} onClick={() => chain().toggleHeading({ level: 2 }).run()} />
      <Tool icon={Bold} label="Bold" active={s.bold} onClick={() => chain().toggleBold().run()} />
      <Tool icon={Italic} label="Italic" active={s.italic} onClick={() => chain().toggleItalic().run()} />
      <Tool icon={UnderlineIcon} label="Underline" active={s.underline} onClick={() => chain().toggleUnderline().run()} />
      <Tool icon={Strikethrough} label="Strikethrough" active={s.strike} onClick={() => chain().toggleStrike().run()} />
      {divider}
      <Tool icon={AlignLeft} label="Align left" active={!s.center && !s.right} onClick={() => chain().setTextAlign('left').run()} />
      <Tool icon={AlignCenter} label="Align center" active={s.center} onClick={() => chain().setTextAlign('center').run()} />
      <Tool icon={AlignRight} label="Align right" active={s.right} onClick={() => chain().setTextAlign('right').run()} />
      {divider}
      <Tool icon={List} label="Bulleted list" active={s.bullet} onClick={() => chain().toggleBulletList().run()} />
      <Tool icon={ListOrdered} label="Numbered list" active={s.ordered} onClick={() => chain().toggleOrderedList().run()} />
      <Tool icon={Quote} label="Quote" active={s.quote} onClick={() => chain().toggleBlockquote().run()} />
    </div>
  );
}

export function RichTextEditor({ onChange }: { onChange: (html: string, text: string) => void }) {
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({ heading: { levels: [2] }, codeBlock: false, code: false, link: { openOnClick: false, autolink: true } }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Placeholder.configure({ placeholder: 'Type your reply...' }),
    ],
    editorProps: { attributes: { class: 'prose-mail tiptap min-h-[240px] px-1 py-3', 'aria-label': 'Email body' } },
    onUpdate: ({ editor: e }) => onChange(e.getHTML(), e.getText().trim()),
  });

  if (!editor) return <div className="min-h-[290px] rounded-lg bg-subtle/60" aria-hidden="true" />;
  return (
    <div>
      <Toolbar editor={editor} />
      <EditorContent editor={editor} />
    </div>
  );
}
