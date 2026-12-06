// 大力工具 Rust 模块后端模板
//
// 这个文件就是你的后端：改下面的命令、编译一次、放进模块目录即可。
// 协议、日志、超时都由 dali-sdk 处理，你不用管。

use dali_sdk::{json, App, Error};

fn main() {
    App::new("Rust 模块模板")
        // 一条命令一行：前端调 module_call 时就会走到这里的闭包。
        .on("hello", |args| {
            Ok(json!({
                "text": "你好，我是 Rust 后端",
                "youSaid": args.get("word").cloned().unwrap_or(json!(null)),
            }))
        })
        // 出错就返回一句人话，界面只显示这一句。
        .on("fail", |_| {
            Err(Error::new(
                "DEMO_FAIL",
                "这是模板里故意报的错：后端出错时，界面只显示这一句人话",
            ))
        })
        // 慢命令演示：超时按清单里的 backend.callTimeoutMs 算，进程还能接着用。
        .on("slow", |_| {
            std::thread::sleep(std::time::Duration::from_millis(3000));
            Ok(json!({ "sleptMs": 3000 }))
        })
        .run(); // 打招呼 + 开始读命令，别再往下写代码
}
