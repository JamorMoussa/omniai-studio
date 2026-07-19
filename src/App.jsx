import { useState } from "react"

import { AppSidebar } from "@/components/app-sidebar"
import { TtsPlayground } from "@/components/tts-playground"
import { PodcastPlayground } from "@/components/podcast-playground"

import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"

function App() {
  const [selectedMenu, setSelectedMenu] = useState({
    id: "text-to-speech",
    title: "Text to speech",
  })

  return (
    <SidebarProvider
      style={{
        "--sidebar-width": "15rem",
      }}
    >
      <AppSidebar
        selectedMenu={selectedMenu.id}
        onSelectMenu={setSelectedMenu}
      />

      <SidebarInset>
        <header className="sticky top-0 z-10 flex h-20 shrink-0 items-center gap-3 border-b bg-background px-6">
          <SidebarTrigger className="-ml-2 md:hidden" />

          <div className="flex min-w-0 flex-col">
            <span className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
              Playground
            </span>
            <h1 className="truncate text-xl font-semibold tracking-tight">
              {selectedMenu.title}
            </h1>
          </div>
        </header>

        <main className="flex min-h-0 flex-1">
          {selectedMenu.id === "text-to-speech" ? <TtsPlayground /> : selectedMenu.id === "podcast" ? <PodcastPlayground /> : (
            <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
              Speech to Text playground coming next.
            </div>
          )}
        </main>
      </SidebarInset>
    </SidebarProvider>
  )
}

export default App
