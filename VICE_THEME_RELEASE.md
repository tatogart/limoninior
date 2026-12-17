# Vice Sunset appearance-only release

Requested2026-11-30: GTA VI inspired theme and global Limochat icon; save unfinished work and resume it afterward. This isolated release starts from deployed5d37df0 and includes no unfinished native rework modules, schema or data changes.

Main app applies vice-six once per browser using appearanceRelease; subsequent explicit theme choice survives reload. Beta similarly applies dark/rose once per account and uses its existing theme controls. User motion preferences remain intact; no extra animation loop. Existing accent/theme editor retained.

Generated original Limochat icon is raster packaged at512/192/180 plus SVG wrappers. Identity/start URL unchanged. Manifest icon URLs carry vice-20261130; first-party service worker advances v42-vice, existing build/reload mechanism retained. Installed OS launchers decide when to refresh their icons; universal instant replacement cannot be guaranteed, especially pre-existing iOS home-screen shortcuts.

Validation:232 Node tests passed; modified JS parse checks, git diff --check passed. Chromium real isolated API390x844 checked theme, icon decoding/manifest asset availability and persistent explicit opt-out. Client builddfafe032e127aa73 on temporary public copy. Physical iOS/Android launcher behavior not tested.

Rollback: revert this appearance commit; no DB rollback. Existing browser themeId vice-six falls back to standard if old source lacks preset. To restore earlier personal theme automatically would require retaining its old value; this rollout does not promise that. All other settings preserved.

Full native rework retained on draft/native-rework-local atf436cf0. Mini App library browser assertion remains unresolved and must be debugged after this request. Do not deploy that draft with this release.
