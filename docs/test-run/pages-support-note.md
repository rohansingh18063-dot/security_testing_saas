# Support access pages: hub edits (not applied)

Built: /settings/support-access (extended), /settings/support-access/log (new).
Hub edits for the owner of Sidebar/ModuleTheme/nav:
- components/enterprise/ui.tsx ENTERPRISE_LINKS: ensure { href: "/settings/support-access", label: "Support access" } exists; optionally add { href: "/settings/support-access/log", label: "Support access log" }.
- Settings hub index: add a card linking /settings/support-access and its log.
API gaps: no staff-side UI (support-staff.controller routes unused by web); actions endpoint is limit-only (max 100 via web, no paging/filter by grant); grant list has no pagination; controller is owner-only (support_access.manage).
