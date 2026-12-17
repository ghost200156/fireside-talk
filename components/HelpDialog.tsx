"use client";

/** Keyboard help. Loaded the first time it is opened, so it is not part of the first load. */
export default function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <div className="settings-scrim" onClick={onClose}>
      <div className="settings help" role="dialog" aria-modal="true" aria-label="快捷键" onClick={(event) => event.stopPropagation()}>
        <div className="settings-head">
          <h2>快捷键</h2>
          <button type="button" className="texty" onClick={onClose}>
            关上
          </button>
        </div>
        <ul className="keys">
          <li><kbd>空格</kbd><kbd>K</kbd> 播放或暂停</li>
          <li><kbd>←</kbd><kbd>→</kbd> 后退或前进 15 秒</li>
          <li><kbd>Home</kbd><kbd>End</kbd> 进度条的开头和结尾</li>
          <li>焦点在某一句上时，<kbd>回车</kbd>跳到那一句</li>
          <li><kbd>?</kbd> 打开这个说明，<kbd>Esc</kbd> 关上</li>
        </ul>
        <p className="field-note">焦点在输入框里时，这些键仍用来打字。播放位置会记在这台浏览器里，下次打开同一集接着听。</p>
      </div>
    </div>
  );
}
