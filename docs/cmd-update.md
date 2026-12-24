# `openupm update`

The `update` command moves installed packages to their newest patch version. The major and minor versions never change, so it should be pretty safe to run on the whole project. If you want to get new major and minor versions too, use [`openupm upgrade`](./cmd-upgrade.md).

_Currently openupm does not install the packages into the project itself. This is left for Unity to do._

You should run this command inside the projects root directory.

## Which version is picked?

| Installed         | Available                              | Result            |
| ----------------- | -------------------------------------- | ----------------- |
| `1.2.0`           | `1.2.5`, `1.3.0`, `2.0.0`              | `1.2.5`           |
| `1.2.0`           | `1.2.1-preview.1`                      | no change         |
| `2.0.0-preview.1` | `2.0.0-preview.4`, `2.0.1-preview.1`   | `2.0.0-preview.4` |
| `2.0.0-preview.1` | `2.0.0-preview.4`, `2.0.0`             | `2.0.0`           |

So you only get previews if you are already on a preview of the same version. Packages are never downgraded.

If the newest version does not support the editor version of your project, openupm takes the newest one that does.

## Which packages are updated?

Only direct dependencies that Unity takes from the openupm registry. To find them, openupm looks at the scoped registries in your `manifest.json`, the same way Unity does it. Everything else is skipped, even if a package with the same name exists on openupm:

- packages from the Unity registry or any other registry
- packages installed from a git url, a local folder or a tarball
- packages embedded in the `Packages` directory

Indirect dependencies are not updated on their own, but new ones get their scopes, so Unity can resolve them.

## Arguments

### Packages

Without arguments the command updates all packages. If some of them can not be updated, they are skipped with a warning and the others are still updated.

```sh
openupm update
```

You can also specify one or more packages by name, without a version. In this case nothing is changed if one of them is not installed, comes from a different source or has unresolved dependencies.

```sh
openupm update com.my.package com.my.other-package
```

## Options

### Force

Use the `--force`/`-f` option to ignore the editor version and unresolved dependencies.

```sh
openupm update com.my.package --force
```

### Registry

Use the `--registry` option to update packages that were installed from a different registry.

```sh
openupm update --registry https://packages.my.registry
```

You can also use the `--no-upstream` option if you don't want to resolve indirect dependencies from the Unity registry.

For more information read [the help article about working with 3rd party registries](./help-registry.md).

### Project directory

If you need to run openupm from somewhere else you can change the working directory using the `--chdir`/`-c` option. This option accepts an **absolute** path to a Unity projects root directory.

```sh
openupm update -c /home/user/dev/MyProject
```

### Windows system-user authentication

This command supports Windows system-user authentication. For more information check out the corresponding [article](./help-system-user.md).
