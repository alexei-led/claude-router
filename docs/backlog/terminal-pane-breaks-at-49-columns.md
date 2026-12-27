---
worth: yes
where: lib/ui/terminal/frame.mjs:48
added: 2026-12-27
---
# the terminal pane breaks its header, tab row and money cells at about 49 body columns

Seen in the review of 2.4.0 at a 120-column terminal with the pane docked, about 49 body columns; 2.3.1 does the same. The header (`routingState`, `lib/ui/terminal/frame.mjs:48-93`) wraps only the engine buttons, and the tab row (`header`, `:133-180`) has no layout narrower than the one without digits. Money cells break too. A fix keeps every control and key reachable at that width and adds one golden for it.
