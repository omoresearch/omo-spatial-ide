# Omo Spatial IDE: source code of the public versions

This repository holds the source code of the Omo Spatial IDE versions that were given to the public.

| Version | Tag |
|---|---|
| 0.14.1 | `omo-v0.14.1` |
| 0.14.0 | `omo-v0.14.0` |
| 0.12.0 | `omo-v0.12.0` |
| 0.1.0 | `omo-v0.1.0` |

Each tag has exactly the files that version was built from. The `main` branch is 0.14.1 with this page on top. The README of each version is in its tag, at `.github/README.md`. Development happens in another place.

## Build

```sh
git clone --branch omo-v0.14.1 https://github.com/omoresearch/omo-spatial-ide.git
cd omo-spatial-ide/omo
npm ci
npm run build
npm start -- --workspace /path/to/project      # http://localhost:3190
```

You need Node.js 24+, Python 3.11+, tmux and Chrome. See [`omo/README.md`](../omo/README.md).

The large 3D art files are not in this repository. Without them the app draws simple rooms.

## License

Omo Spatial IDE is built on [Eclipse Theia](https://github.com/eclipse-theia/theia). The code of these versions is under the [Eclipse Public License 2.0](../LICENSE-EPL), with the secondary licenses listed in [`NOTICE.md`](../NOTICE.md), unless a file states otherwise. Third-party parts keep their own licenses. Eclipse Theia is a trademark of the Eclipse Foundation.
