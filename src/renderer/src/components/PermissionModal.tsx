import { useAppDispatch, useAppState } from '../store'

export default function PermissionModal(): React.JSX.Element | null {
  const state = useAppState()
  const dispatch = useAppDispatch()
  const req = state.permissions[0]
  if (!req) return null

  const answer = (allow: boolean, always: boolean): void => {
    window.api.respondPermission(req.id, allow, always)
    dispatch({ type: 'permission-resolved', id: req.id })
  }

  let inputText = ''
  try {
    inputText = typeof req.input === 'string' ? req.input : JSON.stringify(req.input, null, 2)
  } catch {
    inputText = String(req.input)
  }

  return (
    <div className="modal-overlay permission-overlay">
      <div className="modal permission-modal">
        <div className="modal-title">工具调用确认</div>
        <div className="permission-tool">{req.toolName}</div>
        <pre className="tool-pre">{inputText.length > 2000 ? inputText.slice(0, 2000) + '\n…' : inputText}</pre>
        <div className="permission-btns">
          <button className="btn btn-danger" onClick={() => answer(false, false)}>
            拒绝
          </button>
          <button className="btn btn-ghost" onClick={() => answer(true, true)}>
            本次会话始终允许
          </button>
          <button className="btn btn-send" onClick={() => answer(true, false)}>
            允许
          </button>
        </div>
      </div>
    </div>
  )
}
