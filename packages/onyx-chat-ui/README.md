# @onyx/onyx-chat-ui

This package exports the React `ChatView`, the `<onyx-chat-shell>` custom element and the types that let a host supply chat messages and receive actions.

## Build from source

From this package, install the dependencies in `pnpm-lock.yaml` with `pnpm install --frozen-lockfile`, then run `pnpm build`. The build reads only the three source CSS files it uses. Run `pnpm sync` to regenerate the optional web-source mirror and its shims. None of these derived files are checked in. Consumers of the built package do not need Git or the Onyx checkout.

The generator reads `web/src` from the commit in `package.json`’s `onyxSourceRevision`, not the currently checked-out branch. That commit must be present in a source build; use a full-history checkout or fetch the named revision if using a shallow clone. To adopt a later Onyx revision, advance that single pin and run `pnpm sync` and `pnpm build`. Compare the rendered chat and CSS before publishing or changing an OpenClaw consumer.
