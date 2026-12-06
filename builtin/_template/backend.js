'use strict';
/**
 * 模块模板的后端：把这段复制到你的模块目录，改个名字就能用。
 * 依赖只有同目录的 dali-sdk.js（单文件、零第三方依赖）。
 */
const dali = require('./dali-sdk');

const app = dali.create({ name: '模块模板' });

// 一条命令 = 一行。返回值会原样变成内核给界面的 data。
app.on('hello', async function (args) {
  return {
    text: '你好，我是模板后端',
    youSaid: args && args.word ? String(args.word) : '（没说什么）',
    at: new Date().toLocaleString('zh-CN'),
  };
});

// 故意报错，用来看界面上的错误话术
app.on('fail', async function () {
  throw dali.error('DEMO_FAIL', '这是模板里故意报的错：后端出错时，界面只显示这一句人话');
});

app.start();
