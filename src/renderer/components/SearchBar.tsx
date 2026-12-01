import { forwardRef } from 'react';
import { Plus, Search } from 'lucide-react';

interface Props {
  value: string;
  onChange: (v: string) => void;
  onEnter: () => void;
  onEscape: () => void;
  onAdd: () => void;
}

/** 搜索栏 + 导入/添加按钮。Enter 复制首项，Esc 清空或隐藏窗口 */
export const SearchBar = forwardRef<HTMLInputElement, Props>(function SearchBar({ value, onChange, onEnter, onEscape, onAdd }, ref) {
  return (
    <div className="toolbar">
      <div className="search">
        <Search size={16} />
        <input
          ref={ref}
          value={value}
          placeholder="搜索账号，按 Enter 复制第一项（/ 或 Ctrl+F 聚焦）"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onEnter();
            else if (e.key === 'Escape') {
              e.stopPropagation();
              onEscape();
            }
          }}
          spellCheck={false}
        />
      </div>
      <button className="btn primary" onClick={onAdd}>
        <Plus size={16} />
        导入 / 添加
      </button>
    </div>
  );
});
