import { App } from 'antd';
import { Copy, ClipboardPaste, Scissors, TextSelect, Undo2, Redo2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';

export type Action = {
  label: string;
  icon: LucideIcon;
  run: () => unknown;
  danger?: boolean;
  disabled?: boolean;
};
type Open = (event: MouseEvent, items: Action[]) => void;
const Context = createContext<Open>(() => {});
export const useMenu = () => useContext(Context);
export const copyText = (text: string) => navigator.clipboard.writeText(text);

function editActions(el: HTMLInputElement | HTMLTextAreaElement): Action[] {
  const password = el instanceof HTMLInputElement && el.type === 'password';
  const selected = el.selectionStart !== el.selectionEnd;
  const command = (name: string) => {
    el.focus();
    document.execCommand(name);
  };
  return [
    {
      label: '撤销',
      icon: Undo2,
      run: () => command('undo'),
      disabled: el.readOnly || !document.queryCommandEnabled('undo'),
    },
    {
      label: '重做',
      icon: Redo2,
      run: () => command('redo'),
      disabled: el.readOnly || !document.queryCommandEnabled('redo'),
    },
    {
      label: '剪切',
      icon: Scissors,
      run: () => command('cut'),
      disabled: password || el.readOnly || !selected,
    },
    { label: '复制', icon: Copy, run: () => command('copy'), disabled: password || !selected },
    {
      label: '粘贴',
      icon: ClipboardPaste,
      disabled: el.readOnly,
      run: async () => {
        const text = await navigator.clipboard.readText();
        if (el.isConnected && text) {
          el.focus();
          document.execCommand('insertText', false, text);
        }
      },
    },
    {
      label: '全选',
      icon: TextSelect,
      run: () => {
        el.focus();
        el.select();
      },
    },
  ];
}

export function MenuProvider({ children }: { children: ReactNode }) {
  const { message } = App.useApp();
  const [menu, setMenu] = useState<{ x: number; y: number; items: Action[] }>();
  const panel = useRef<HTMLDivElement>(null);
  const open: Open = (e, items) => {
    if (!e.currentTarget.contains(e.target as Node)) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, items });
  };
  useEffect(() => {
    function context(e: globalThis.MouseEvent) {
      e.preventDefault();
      const el = e.target;
      let items: Action[] = [];
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        if (!el.disabled) items = editActions(el);
      } else {
        const selected = window.getSelection()?.toString();
        if (selected) items = [{ label: '复制', icon: Copy, run: () => copyText(selected) }];
      }
      setMenu(items.length ? { x: e.clientX, y: e.clientY, items } : undefined);
    }
    document.addEventListener('contextmenu', context);
    return () => document.removeEventListener('contextmenu', context);
  }, []);
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el || !menu) return;
    el.style.left = Math.max(6, Math.min(menu.x, innerWidth - el.offsetWidth - 6)) + 'px';
    el.style.top = Math.max(6, Math.min(menu.y, innerHeight - el.offsetHeight - 6)) + 'px';
    const close = () => setMenu(undefined);
    const outside = (e: Event) => {
      if (!el.contains(e.target as Node)) close();
    };
    function key(e: KeyboardEvent) {
      if (!el) return;
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.stopPropagation();
        close();
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        const nodes = Array.from(el.querySelectorAll<HTMLButtonElement>('button:enabled'));
        const idx = nodes.indexOf(document.activeElement as HTMLButtonElement);
        nodes[(idx + (e.key === 'ArrowDown' ? 1 : idx < 0 ? 0 : -1) + nodes.length) % nodes.length]?.focus();
      }
    }
    document.addEventListener('keydown', key, true);
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    document.addEventListener('scroll', outside, true);
    return () => {
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      document.removeEventListener('scroll', outside, true);
    };
  }, [menu]);
  return (
    <Context.Provider value={open}>
      {children}
      {menu &&
        createPortal(
          <div className="app-menu" role="menu" ref={panel} onMouseDown={(e) => e.preventDefault()}>
            {menu.items.map(({ label, icon: Icon, disabled, danger, run }) => (
              <button
                key={label}
                role="menuitem"
                disabled={disabled}
                className={danger ? 'destructive' : ''}
                onClick={async () => {
                  setMenu(undefined);
                  try {
                    await run();
                  } catch (e) {
                    message.error(String(e));
                  }
                }}
              >
                <Icon size={16} />
                {label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </Context.Provider>
  );
}
