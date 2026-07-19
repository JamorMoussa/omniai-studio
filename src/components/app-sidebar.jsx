import { OmniAIWorkspace } from "@/components/omniai-workspace"
import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
  SidebarRail,
  SidebarGroup,
  SidebarGroupLabel,
} from "@/components/ui/sidebar"
import { AudioLinesIcon, PodcastIcon } from "lucide-react"
import { NavMenu } from "./NavMenu"

export function AppSidebar({
  selectedMenu,
  onSelectMenu,
  ...props
}) {
  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <OmniAIWorkspace />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Playground</SidebarGroupLabel>
          <NavMenu
            title="Text to speech"
            icon={<AudioLinesIcon aria-hidden="true" />}
            isActive={selectedMenu === "text-to-speech"}
            onClick={() => onSelectMenu({
              id: "text-to-speech",
              title: "Text to speech",
            })}
          />

          <NavMenu
            title="Podcast"
            icon={<PodcastIcon aria-hidden="true" />}
            isActive={selectedMenu === "podcast"}
            onClick={() => onSelectMenu({ id: "podcast", title: "Podcast" })}
          />

          {/* <NavMenu
            title="Speech to Text"
            icon={<Speech aria-hidden="true" />}
            isActive={selectedMenu === "speech-to-text"}
            onClick={() => onSelectMenu({
              id: "speech-to-text",
              title: "Speech to Text",
            })}
          /> */}
        </SidebarGroup>
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  );
}
