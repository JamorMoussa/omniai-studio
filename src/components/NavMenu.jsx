import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"

export function NavMenu({ title, icon, isActive = false, onClick }) {
  return (
    <SidebarMenu className="mb-1.5 last:mb-0">
      <SidebarMenuItem>
        <SidebarMenuButton
          tooltip={title}
          isActive={isActive}
          onClick={onClick}
          className="h-10 gap-3 rounded-lg bg-transparent px-3 text-neutral-950 hover:bg-sidebar-accent hover:text-neutral-950 data-active:bg-[#E5E5E1] data-active:text-neutral-950 data-active:hover:bg-[#E5E5E1] dark:text-white dark:hover:bg-neutral-700 dark:data-active:bg-neutral-700 dark:data-active:hover:bg-neutral-700"
        >
          <span className="flex size-4 shrink-0 items-center justify-center [&>svg]:size-4">
            {icon}
          </span>

          <span className="min-w-0 flex-1 truncate font-semibold">{title}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
