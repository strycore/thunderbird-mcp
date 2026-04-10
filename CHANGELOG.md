## [1.2.1](https://github.com/strycore/thunderbird-mcp/compare/v1.2.0...v1.2.1) (2026-04-10)


### Bug Fixes

* Add attendees support to calendar events ([88d7fd3](https://github.com/strycore/thunderbird-mcp/commit/88d7fd380074fb6834c97ba7fefa833480a49457))

# [1.2.0](https://github.com/strycore/thunderbird-mcp/compare/v1.1.0...v1.2.0) (2026-04-06)


### Bug Fixes

* **listUnreadMessages:** stop after processing filtered account ([3688e3b](https://github.com/strycore/thunderbird-mcp/commit/3688e3b21869e128a97a7854e1ebf064e620cbbb))
* sanitize control characters in all tool responses ([cdabf6b](https://github.com/strycore/thunderbird-mcp/commit/cdabf6b87c2b09e741d981a170c60ec4177b6cae))


### Features

* add full contacts CRUD support ([f969461](https://github.com/strycore/thunderbird-mcp/commit/f969461824cb5955d9fdf9dc5157a64cb694c871))
* Add sendMailDirect ([ad28f16](https://github.com/strycore/thunderbird-mcp/commit/ad28f161ae742ab84b73221bf9a88935a907d656))

# [1.1.0](https://github.com/strycore/thunderbird-mcp/compare/v1.0.0...v1.1.0) (2026-02-20)


### Bug Fixes

* prefer event-capable calendars when no calendarId specified ([0bef235](https://github.com/strycore/thunderbird-mcp/commit/0bef2355b93650881413aa6e6796a1a565238778))


### Features

* add title, status, and sort filters to getCalendarEvents ([fbd33d8](https://github.com/strycore/thunderbird-mcp/commit/fbd33d8f4886d82639320c42048a0a52beee2dc3))

# 1.0.0 (2026-02-04)


### Bug Fixes

* add repositoryUrl to detach from upstream fork ([73cba30](https://github.com/strycore/thunderbird-mcp/commit/73cba3039ca5d16ae1c760b3210a1f0297eda6e1))
* exclude Spam, Trash, and All Mail from unread count ([0d60a3d](https://github.com/strycore/thunderbird-mcp/commit/0d60a3d67785bac3b7c000eb3ad9c1c9ca85ef85))
* prioritize Inbox folders in searchMessages ([b1a41f4](https://github.com/strycore/thunderbird-mcp/commit/b1a41f4da340778aeb2198def4cdd9e52bfe0158))
* sort searchMessages results by date (newest first) ([46e5904](https://github.com/strycore/thunderbird-mcp/commit/46e590485440c580975dd0e92cbc36a04578d5f3))
* use 'command -v' instead of 'which' (not in Fedora minimal) ([db252dd](https://github.com/strycore/thunderbird-mcp/commit/db252dd2e0e54000a3ad08321c1076fdd40c22d3))


### Features

* add CI/CD with Taskfile and semantic-release ([5d6da51](https://github.com/strycore/thunderbird-mcp/commit/5d6da51f768dfbf671632e6c6619149e91fc96fa))
* add listUnreadMessages tool ([36cd1c5](https://github.com/strycore/thunderbird-mcp/commit/36cd1c5afc9a818bf47d8b3894066ddd538bb240))
* add trashMessage tool ([53787e6](https://github.com/strycore/thunderbird-mcp/commit/53787e68415dfbe76e8829b2f2d186d797287753))

# Changelog

All notable changes to this project will be documented in this file.
