# Rust 模块模板

用 Rust 写模块后端的最小模板。协议和 Node 版完全一样（`modules/_template/dali-sdk.js`），
SDK 在 `sdk/rust/`，只用标准库。

## 五步上手

1. 复制整个文件夹，改名成你的模块 id（文件夹名 = 清单里的 `id`，别用下划线开头）。
2. 改 `manifest.json` 里的 `id` / `name` / `icon`（icon 是侧栏上的一两个字）。
3. 打开 `src/main.rs` 改命令（一个 `.on("命令名", |args| …)` 就是一条命令）。
4. 在本文件夹里跑 `build.ps1`：它编译本文件夹的 `Cargo.toml`，把产物复制成
   `backend.exe` 放在这里（`manifest.json` 的 `backend.cmd` 就是指向它）。
5. 重新扫描模块列表，侧栏出现后点开就能用——不用重编主程序，也不用重启应用。

## 注册一条命令

```rust
use dali_sdk::{json, App, Error};

fn main() {
    App::new("我的模块")
        .on("hello", |args| Ok(json!({ "text": "你好", "youSaid": args.get("word").cloned().unwrap_or(json!(null)) })))
        .on("fail", |_| Err(Error::new("DEMO_FAIL", "一句人话")))
        .run();   // 打招呼 + 开始读命令，别再往下写代码
}
```

- `app.on(cmd, fn)`：命令名自己定（别用内核已有的名字）。回调参数是这条命令的 `args`（对象），
  返回 `Ok(json!(...))` 就是前端拿到的 `data`；返回 `Err(Error::new(code, 人话))` 就是一句人话。
- `dali_sdk::log("…")`：写日志，进 `logs/<id>.log`；**不要用 `println!`**，标准输出只准放协议。
- `dali_sdk::event("进度", json!({"done":1}))`：发事件给前端。
- 超时按清单 `backend.callTimeoutMs`（默认 10 秒）；超时只影响这一条命令，进程还能接着用。
- 收到 `shutdown` 或 stdin 关闭会自己退出，不留孤儿进程。

## 编译

```powershell
# 在本文件夹里
powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
```

`build.ps1` 用 `cargo +stable-x86_64-pc-windows-gnu build --release` 编本文件夹的工程，
再把 `target/release/dali-module-template.exe` 复制成 `backend.exe`。
Windows 上如果默认工具链是 MSVC 又没装 C++ 生成工具，就用上面这个 gnu 工具链。

## 跨平台

SDK 只用标准库，Linux / macOS 上同样的代码直接 `cargo build` 就行，产物没有 `.exe` 后缀；
把这台机器上编出来的产物放进模块目录时，清单 `backend.cmd` 要写对应的文件名。

## 依赖路径

模板的 `Cargo.toml` 里写的是 `dali-sdk = { path = "../../sdk/rust" }`：
模板放在仓库的 `modules/<你的模块id>/` 下时（两层到仓库根），这个相对路径正好指向仓库里的 SDK。
复制到别的位置时，把它改成 SDK 的实际路径。
