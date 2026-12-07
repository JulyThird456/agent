import { AppProvider } from './store'
import Sidebar from './components/Sidebar'
import ChatPanel from './components/ChatPanel'
import SettingsModal from './components/SettingsModal'

export default function App(): React.JSX.Element {
  return (
    <AppProvider>
      <div className="app">
        <Sidebar />
        <ChatPanel />
        <SettingsModal />
      </div>
    </AppProvider>
  )
}
