# `openupm upgrade`

The `upgrade` command moves installed packages to their latest version, including new major and minor versions. A new major version can break your code, so check the changelogs first. If you only want patches, use [`openupm update`](./cmd-update.md).

You should run this command inside the projects root directory.

It follows the same rules as `update` about [which packages are updated](./cmd-update.md#which-packages-are-updated) and has the same options. The only thing that is different is how the version is picked.

## Arguments

### Packages

Without arguments the command upgrades all packages.

```sh
openupm upgrade
```

You can also specify one or more packages by name, without a version.

```sh
openupm upgrade com.my.package com.my.other-package
```

## Options

### Preview

By default openupm only picks stable versions. The only exception is a package that is already on a preview: it can move to a newer preview of the same version, for example from `2.0.0-preview.1` to `2.0.0-preview.4`.

Use the `--preview` option to include all previews.

```sh
openupm upgrade --preview
openupm upgrade --preview com.my.package
```

For all the other options see the [`update` doc page](./cmd-update.md#options).
