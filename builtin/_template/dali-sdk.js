'use strict';
/**
 * DaLiTools 模块后端 SDK —— 单文件、零第三方依赖，只用 node 内置模块。
 *
 * 一个能跑的后端（注册一条命令就一行）：
 *
 *   const dali = require('./dali-sdk').create({ name: '我的模块' });
 *   dali.on('hello', async (args) => ({ text: '你好，我是后端' }));
 *   dali.start();
 *
 * 协议：stdin / stdout 一行一个 JSON。
 *   内核 → 后端：{"type":"call","id":1,"cmd":"hello","args":{}}
 *                 {"type":"shutdown"}
 *   后端 → 内核：{"type":"hello","name":"…","api":1,"commands":["hello"]}
 *                 {"type":"result","id":1,"ok":true,"data":{…}}
 *                 {"type":"result","id":1,"ok":false,"error":{"code":"X","message":"人话"}}
 *
 * 约定：
 *   - 命令要先把名字注册好，再调 start()；start() 之后立刻打招呼，内核只认第一次 hello。
 *   - 命令可以返回 Promise；返回 undefined 当作 null。
 *   - 抛错时带 code 的 Error（dali.error('X','人话')）会原样变成错误码 + 人话。
 *   - 不要往 stdout 打印别的东西（日志走 dali.log，内核会收进 logs/<id>.log）。
 *   - 每条命令默认 10 秒超时，清单里 backend.callTimeoutMs 可改。
 */
const readline = require('node:readline');

function makeError(code, message) {
  const e = new Error(message || '模块后端报错了，但没说是为什么');
  e.code = code || 'BACKEND_ERROR';
  return e;
}

function create(opts) {
  opts = opts || {};
  const name = opts.name || '未命名模块';
  const handlers = new Map();

  function write(obj) {
    try {
      process.stdout.write(JSON.stringify(obj) + '\n');
    } catch (e) {
      /* stdout 断了说明主程序已经走了，不用再喊 */
    }
  }

  function log(msg) {
    try {
      process.stderr.write(String(msg) + '\n');
    } catch (e) {}
  }

  const dali = {
    name: name,
    log: log,
    error: makeError,

    /** 注册一条命令；同一名字后注册的覆盖前面的 */
    on(cmd, fn) {
      handlers.set(String(cmd), fn);
      return dali;
    },

    /** 回复内核：只有 SDK 自己该调，模块作者不用管 */
    async dispatch(msg) {
      const cmd = msg.cmd;
      const fn = handlers.get(cmd);
      if (!fn) {
        return {
          type: 'result',
          id: msg.id,
          ok: false,
          error: { code: 'CMD_NOT_FOUND', message: '模块「' + name + '」没有这条命令：' + cmd },
        };
      }
      try {
        const data = await fn(msg.args === undefined ? {} : msg.args, {
          name: name,
          log: log,
          moduleDir: process.env.DALI_MODULE_DIR || '',
        });
        return { type: 'result', id: msg.id, ok: true, data: data === undefined ? null : data };
      } catch (e) {
        const code = (e && e.code) || 'BACKEND_ERROR';
        const message = (e && e.message) || '模块后端报错了，但没说是为什么';
        log('命令 ' + cmd + ' 出错：' + code + ': ' + message);
        return { type: 'result', id: msg.id, ok: false, error: { code: code, message: message } };
      }
    },

    /** 打完招呼，开始读 stdin。注册命令请在 start() 之前做完。 */
    start() {
      process.on('uncaughtException', function (e) {
        log('未捕获的异常：' + ((e && e.stack) || e));
      });
      process.on('unhandledRejection', function (e) {
        log('没处理的 Promise 拒绝：' + ((e && e.stack) || e));
      });

      const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
      rl.on('line', async function (line) {
        line = (line || '').trim();
        if (!line) return;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch (e) {
          log('收到不是 JSON 的一行，忽略：' + line.slice(0, 120));
          return;
        }
        if (msg.type === 'shutdown') {
          log('收到 shutdown，自己退出');
          process.exit(0);
        }
        if (msg.type !== 'call') return;
        write(await dali.dispatch(msg));
      });
      rl.on('close', function () {
        // 主程序关掉了管道：跟着退，不留孤儿进程
        process.exit(0);
      });

      write({ type: 'hello', name: name, api: 1, commands: Array.from(handlers.keys()) });
      return dali;
    },
  };

  return dali;
}

module.exports = { create: create, error: makeError };
