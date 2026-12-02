import { forwardRef } from 'react';
import { Plus, Search, X } from 'lucide-react';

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
        <Search size={16} className="search-ico" aria-hidden="true" />
        <input
          ref={ref}
          value={value}
          aria-label="搜索验证器账号"
          placeholder="搜索账号，按 Enter 复制第一项"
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
        {value ? (
          <button type="button" className="search-clear" aria-label="清空搜索" title="清空搜索" onClick={() => onChange('')}>
            <X size={14} aria-hidden="true" />
          </button>
        ) : (
          <kbd className="search-kbd" aria-hidden="true">
            /
          </kbd>
        )}
      </div>
      <button type="button" className="btn primary" onClick={onAdd}>
        <Plus size={16} aria-hidden="true" />
        导入 / 添加
      </button>
    </div>
  );
});
