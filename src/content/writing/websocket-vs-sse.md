---
title: 'WebSocket 与 SSE：从通信原理到前端实时应用'
description: '从通信原理、浏览器 API 与 Node.js 示例出发，比较 WebSocket 和 SSE 的选型，理解 AI 流式响应、断线恢复、鉴权、代理缓冲与背压。'
publishDate: 2026-10-19
tags: ['Frontend', 'WebSocket', 'SSE', 'HTTP', 'Node.js']
category: 'Frontend Engineering'
featured: false
draft: false
readingTime: 40
language: 'zh-CN'
---

任务进度持续刷新、消息通知自动出现、AI 回答逐段显示，这些功能都需要页面在打开之后继续接收新数据。实现它们时，经常会遇到两个名字：**WebSocket，通常简称 WS；Server-Sent Events，简称 SSE。**

WebSocket 提供一条双方都能主动发送消息的连接；SSE 让服务器在一个 HTTP 响应中持续发送文本事件。它们都能支持实时更新，但通信方式、浏览器 API 和需要自行补齐的能力不同。[1]、[2]

本文从 JavaScript 与 HTTP 的基础知识出发，先理解原理，再比较选型，最后通过一个可以在本地运行的例子观察差异。示例使用浏览器原生 API 和 Node.js，不依赖前端框架。

## 一、实时更新究竟要解决什么问题

以渲染任务为例：用户提交一个任务后，希望看到进度从 0% 增长到 100%。提交任务只需要一次普通 HTTP 请求，之后的问题是：**服务器上的进度变化，应该怎样到达页面？**

几种常见设计如下：

| 方式      | 一次交互如何进行                                               | 用在任务进度上的表现                             |
| --------- | -------------------------------------------------------------- | ------------------------------------------------ |
| 短轮询    | 客户端定时请求当前状态，服务器每次立即响应                     | 例如每 3 秒查询一次；没有变化也会发请求          |
| 长轮询    | 客户端发出请求，服务器等到有变化或超时才响应，客户端随后再请求 | 减少无变化时的请求，但每次响应后需要重新发起请求 |
| SSE       | 客户端发出请求，服务器保持响应流，在其中陆续写入事件           | 同一个响应可以连续发送多次进度                   |
| WebSocket | 建立连接后，客户端和服务器都可以主动发送消息                   | 同一条连接可以同时承担提交指令、进度推送等通信   |

这张表展示的是交互模式。具体延迟与成本还取决于更新频率、连接数量和实现方式，不能只根据技术名称排序。

这里有两个容易混淆的概念：

- **HTTP 连接复用不等于业务推送。** HTTP keep-alive 允许多次请求复用底层连接，不代表服务器自动获得了向页面发送任意业务消息的接口。
- **HTTP 响应可以逐步生成。** `response.json()`、`response.text()` 会等待完整响应体；通过响应流则可以边接收边处理。SSE 正是持续响应的一种应用方式。[3]

因此，需要判断的是业务消息怎样流动：主要是服务器通知页面，还是两端都在持续主动发送数据。

## 二、WebSocket 和 SSE 分别怎样工作

### WebSocket：建立连接后，双方都可以主动发送

WebSocket 是一种支持**全双工通信**的协议。全双工的意思是：连接建立之后，两端都可以独立发送消息，不必等待对方先发起一次请求。[1]

在前端代码中，最直观的区别是两边都有发送能力：

```js
const socket = new WebSocket('wss://example.com/ws');

socket.addEventListener('open', () => {
  socket.send(
    JSON.stringify({
      type: 'subscribe',
      topic: 'task:42',
    }),
  );
});

socket.addEventListener('message', (event) => {
  console.log('服务器消息：', event.data);
});
```

这是 API 示意，`example.com` 是占位地址；后面会提供真正可运行的本地服务。`send()` 应在连接进入 `OPEN` 状态后调用，直接在构造函数后发送可能遇到连接尚未建立的错误。[4]

#### 它与 HTTP 有什么关系

在常见的 **HTTP/1.1 建连方式**中，浏览器先发送包含升级请求的 HTTP 握手。下面省略了具体随机值和部分请求头：

```http
GET /ws HTTP/1.1
Host: example.com
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Key: <随机值的 Base64 编码>
Sec-WebSocket-Version: 13
```

服务器接受后，返回：

```http
HTTP/1.1 101 Switching Protocols
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Accept: <根据握手规则计算的值>
```

接下来在这条连接上传输的是 WebSocket 帧，业务层看到的是一条条消息。浏览器已经处理了协议分帧与组装，`message` 事件不是直接把 TCP 数据包暴露给 JavaScript。[1]

上述流程限定于 HTTP/1.1。HTTP/2 另有通过 **extended CONNECT** 承载 WebSocket 的标准机制，因此不能把“先 Upgrade，再返回 101”理解成所有 HTTP 版本下唯一的建立方式。[5]

几个名字也需要分开：

| 名字                 | 含义                                            |
| -------------------- | ----------------------------------------------- |
| WebSocket / WS       | 通常指 WebSocket 协议或相关连接                 |
| `ws://`              | 未使用 TLS 的 WebSocket URL                     |
| `wss://`             | 使用 TLS 的 WebSocket URL                       |
| 浏览器的 `WebSocket` | 浏览器提供的 JavaScript API                     |
| npm 的 `ws`          | Node.js 的 WebSocket 实现库；后文用它搭建服务端 |

WebSocket 原生支持文本与二进制消息。JSON 只是文本消息中常用的一种业务编码，不是 WebSocket 强制规定的数据结构。[1]、[4]、[6]

### SSE：服务器在同一个 HTTP 响应中持续发送事件

SSE 的全称是 **Server-Sent Events**，即服务器发送事件。浏览器先发起 HTTP 请求，服务器返回 `Content-Type: text/event-stream`，之后在响应体里陆续写入符合规则的 UTF-8 文本。[2]

一个响应可以简化为：

```http
HTTP/1.1 200 OK
Content-Type: text/event-stream
Cache-Control: no-cache

retry: 3000

id: 41
event: progress
data: {"taskId":"task-42","progress":40}

id: 42
event: progress
data: {"taskId":"task-42","progress":60}

```

响应头只在这个响应开始时发送一次。后面的多条事件都在同一个响应体中，因此 SSE 并不需要“每推一条消息，就重新发送一整套 HTTP 请求头”。

事件格式中最有用的字段如下：[2]、[7]

| 字段            | 作用                                           | 容易误解的地方                                                     |
| --------------- | ---------------------------------------------- | ------------------------------------------------------------------ |
| `data:`         | 事件数据，可以是普通文本，也可以是 JSON 字符串 | 浏览器不会自动把 JSON 字符串转成对象                               |
| `event:`        | 事件名称，例如 `progress`                      | 自定义事件用 `addEventListener` 监听；未指定名称时默认为 `message` |
| `id:`           | 设置事件 ID，供客户端记录恢复位置              | ID 不会让服务端自动保存或补发历史消息                              |
| `retry:`        | 设置重连等待时间，单位毫秒，值为十进制数字     | 它不是推送间隔；浏览器也可能增加额外退避等待                       |
| 以 `:` 开头的行 | 注释，可用作保活                               | 注释不会触发业务消息事件                                           |
| 空行            | 结束一个事件块                                 | 只换一次行不够；常见写法是以 `\n\n` 结尾                           |

多个 `data:` 行会拼接成一个包含换行的字符串。例如：

```text
data: 第一行
data: 第二行

```

收到的 `event.data` 是 `"第一行\n第二行"`。如果业务约定每条数据是 JSON，服务端通常使用 `JSON.stringify()` 生成一行 `data:`，前端再使用 `JSON.parse()` 解析。

浏览器提供的原生接收 API 是 `EventSource`：

```js
const source = new EventSource('/events');

source.addEventListener('progress', (event) => {
  const data = JSON.parse(event.data);
  console.log('进度：', data.progress);
  console.log('事件 ID：', event.lastEventId);
});

// 页面不再需要订阅时，主动释放连接。
// source.close();
```

`EventSource` 没有 `.send()` 方法。**单向的是这条事件流，不是整个应用。** 页面仍然可以另外调用 `fetch()` 提交任务、取消任务或发送聊天消息。[2]、[8]

例如，一个合理的任务系统可以设计成：

1. `POST /tasks`：创建任务，拿到 `taskId`。
2. `GET /tasks/{taskId}/events`：订阅任务进度。
3. `POST /tasks/{taskId}/cancel`：需要时取消任务。

这个系统在业务上可以双向交互，但上行使用普通 HTTP，下行使用 SSE。

## 三、两者的核心区别，以及怎样选型

下面以**浏览器原生 `WebSocket` 与原生 `EventSource`** 为基准比较。使用第三方客户端库后，部分能力可以扩展。

| 维度             | WebSocket                                              | SSE + 原生 EventSource                                |
| ---------------- | ------------------------------------------------------ | ----------------------------------------------------- |
| 通信方向         | 同一条逻辑连接支持双向主动发消息                       | 当前事件流只承担服务器到客户端的推送                  |
| 与 HTTP 的关系   | 使用握手机制建立 WebSocket 通信；HTTP/1.1 常见 Upgrade | 持续存在的 HTTP 响应                                  |
| 数据形式         | 原生支持文本、二进制                                   | UTF-8 文本；可以承载 JSON                             |
| 浏览器入口       | `new WebSocket(url)`                                   | `new EventSource(url)`                                |
| 客户端发送       | `socket.send()`                                        | 通过另一个普通 HTTP 请求等方式发送                    |
| 消息边界         | 浏览器按 WebSocket 消息交付                            | 浏览器按 SSE 格式解析并交付事件                       |
| 自动重连         | 原生 API 不提供，需要应用或库实现                      | 内置有条件的自动重连，可由 `close()` 停止             |
| 断线恢复位置     | 业务自行设计游标或序号                                 | 提供 `id` 与 `Last-Event-ID` 机制；服务端仍要实现补发 |
| 自定义请求头     | 浏览器构造函数不提供任意 `headers` 选项                | 原生 EventSource 同样不提供任意 `headers` 选项        |
| 常见基础设施工作 | 配置 WebSocket 握手转发、连接生命周期                  | 检查响应缓冲、流式输出、超时                          |
| 消息可靠性       | 不自动保证业务处理成功或断线补发                       | 不自动保证业务处理成功或断线补发                      |

协议和 API 能力分别见 WebSocket、SSE 的标准及接口文档；部署细节见 NGINX 文档。[1]、[2]、[4]、[9]、[10]、[11]

### 从消息流向做工程选择

以下是基于通信需求的选型建议，不是协议对业务场景的硬性限制：

| 场景                                     | 优先评估                       | 判断原因                                            |
| ---------------------------------------- | ------------------------------ | --------------------------------------------------- |
| 渲染、转码、导出、AI 生图进度            | SSE                            | 提交操作次数少，后续主要接收进度和结果              |
| 通知、订单状态、实时日志                 | SSE                            | 页面主要订阅服务器已经产生的变化                    |
| 提交一个问题，逐段接收 AI 文本回答       | HTTP 流式响应，常使用 SSE 格式 | 请求体一次发出，输出随后持续返回；Fetch 可配合 POST |
| 多人协同编辑、共享光标、持续状态同步     | WebSocket                      | 两端都需要频繁主动传递状态                          |
| 网页终端、频繁的双向控制、实时二进制消息 | WebSocket                      | 同一连接上的双向通信与二进制能力更贴近需求          |
| 每分钟更新一次的简单状态页               | 普通 HTTP 轮询也可满足需求     | 实时性要求不高时，可以先采用更容易维护的方案        |

如果一个应用同时有这些需求，也可以组合使用：协同状态走 WebSocket，独立任务进度走 SSE，文件上传和普通查询仍走 HTTP。是否共用通道，要看现有架构与维护成本。

不应直接得出“WebSocket 一定比 SSE 快”或“SSE 一定更省资源”的结论。两者在建立通道后都能持续发送数据，实际表现还要观察消息大小、发送频率、压缩与代理缓冲、慢客户端数量，以及前端渲染开销。

## 四、动手运行：用同一个页面观察两种通信

这个实验包含两个文件：`server.mjs` 和 `index.html`，放在同一个目录中。

- SSE 部分模拟一个进度从 0% 到 100% 的任务，结束后发送 `done` 事件。
- WebSocket 部分允许页面发送聊天文本，服务端返回 `ack`，同时每隔几秒主动推送一条状态。

实验只监听本机地址，使用同源页面。它用于观察消息和连接的行为；鉴权、消息持久化、历史补发等会在后文讨论。

### 1. 安装与启动

准备 Node.js 24，然后在一个新目录执行：

```bash
npm init -y
npm install ws@8.22.0
```

将下面两个文件保存到这个目录，随后运行：

```bash
node server.mjs
```

浏览器访问 [http://127.0.0.1:3000](http://127.0.0.1:3000)。请通过这个地址加载页面，使页面和接口使用同一个来源。

`.mjs` 文件使用 ES Module 语法；浏览器端使用原生 `WebSocket`，不需要安装浏览器版本的 `ws`。`ws` 的使用方式可参考其官方文档。[6]

### 2. 服务端：server.mjs

```js
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import WebSocket, { WebSocketServer } from 'ws';

const html = readFileSync(new URL('./index.html', import.meta.url));
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname;
  if (req.method === 'GET' && path === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }
  if (req.method !== 'GET' || path !== '/events') {
    res.writeHead(404);
    return res.end('Not found');
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write('retry: 1500\n\n');
  let step = 0;
  let timer;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearInterval(timer);
    console.log('SSE: timer cleared');
  };
  const send = (event, id, data) => {
    res.write(`event: ${event}\nid: ${id}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  res.on('close', cleanup);
  res.on('error', (error) => {
    console.error('SSE error:', error.message);
    cleanup();
    res.destroy();
  });
  // 每次连接都重新开始演示；本例没有基于 Last-Event-ID 重放历史。
  timer = setInterval(() => {
    if (res.destroyed || res.writableEnded) return cleanup();
    step += 1;
    send('task-progress', step, { percent: step * 20 });
    if (step === 5) {
      send('done', step + 1, { message: '任务完成' });
      cleanup();
      res.end();
    }
  }, 1000);
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
wss.on('error', console.error);
wss.on('connection', (socket) => {
  const send = (data) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
  };
  const timer = setInterval(() => {
    send({ type: 'status', time: new Date().toISOString() });
  }, 3000);
  socket.on('message', (raw, isBinary) => {
    try {
      if (isBinary) throw new Error('本例只接收文本 JSON');
      const message = JSON.parse(raw.toString());
      if (message?.type !== 'chat' || typeof message.text !== 'string') {
        throw new Error('需要 {type:"chat", text:"..."}');
      }
      send({ type: 'ack', text: message.text });
    } catch (error) {
      send({ type: 'error', message: error.message });
    }
  });
  socket.on('close', () => {
    clearInterval(timer);
    console.log('WS: timer cleared');
  });
  socket.on('error', (error) => {
    console.error('WS error:', error.message);
    clearInterval(timer);
    socket.terminate();
  });
});
server.on('error', console.error);
server.listen(3000, '127.0.0.1', () => console.log('http://127.0.0.1:3000'));
```

### 3. 浏览器页面：index.html

```html
<!doctype html>
<html lang="zh-CN">
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>WebSocket 与 SSE 实验</title>
  <style>
    body {
      max-width: 780px;
      margin: 32px auto;
      padding: 0 16px;
      font: 16px sans-serif;
    }
    pre {
      min-height: 80px;
      padding: 12px;
      background: #f3f5f7;
      white-space: pre-wrap;
    }
    button,
    input {
      padding: 8px;
      margin: 4px 0;
    }
  </style>
  <h1>WebSocket 与 SSE 实验</h1>
  <h2>SSE：接收服务端进度</h2>
  <button id="sseStart">开始接收</button>
  <button id="sseStop">关闭 SSE</button>
  <pre id="sseLog"></pre>
  <h2>WebSocket：发送消息与接收推送</h2>
  <button id="wsConnect">连接 WS</button>
  <button id="wsClose">关闭 WS</button>
  <input id="message" value="你好，服务端" aria-label="消息内容" />
  <button id="wsSend">发送消息</button>
  <pre id="wsLog"></pre>
  <script type="module">
    const $ = (id) => document.getElementById(id);
    const log = (id, message) => {
      $(id).textContent += `${message}\n`;
    };
    let source = null;
    let socket = null;

    $('sseStart').onclick = () => {
      source?.close();
      const current = new EventSource('/events');
      source = current;
      current.onopen = () => log('sseLog', 'SSE 已连接');
      current.addEventListener('task-progress', (event) => {
        const data = JSON.parse(event.data);
        log('sseLog', `事件 ${event.lastEventId}：进度 ${data.percent}%`);
      });
      current.addEventListener('done', (event) => {
        log('sseLog', JSON.parse(event.data).message);
        current.close(); // 正常完成后主动关闭，避免 EventSource 重新连接。
        if (source === current) source = null;
      });
      current.onerror = () =>
        log(
          'sseLog',
          current.readyState === EventSource.CLOSED
            ? '连接已关闭'
            : '连接中断，等待自动重连',
        );
    };
    $('sseStop').onclick = () => {
      source?.close();
      source = null;
      log('sseLog', '已手动关闭 SSE');
    };

    $('wsConnect').onclick = () => {
      if (socket && socket.readyState < WebSocket.CLOSING) return;
      const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
      const current = new WebSocket(`${protocol}://${location.host}/ws`);
      socket = current;
      current.onopen = () => log('wsLog', 'WS 已连接，可以发送消息');
      current.onmessage = (event) => log('wsLog', `收到：${event.data}`);
      current.onerror = () => log('wsLog', 'WS 出错，详细信息见浏览器控制台');
      current.onclose = (event) => {
        log('wsLog', `WS 已关闭，code=${event.code}`);
        if (socket === current) socket = null;
      };
    };
    $('wsSend').onclick = () => {
      if (socket?.readyState !== WebSocket.OPEN)
        return log('wsLog', '请先连接 WS');
      const text = $('message').value.trim();
      if (!text) return;
      socket.send(JSON.stringify({ type: 'chat', text }));
      log('wsLog', `发送：${text}`);
    };
    $('wsClose').onclick = () => socket?.close(1000, 'user closed');
    window.addEventListener('pagehide', () => {
      source?.close();
      socket?.close();
    });
  </script>
</html>
```

### 4. 运行后重点观察什么

点击开始按钮，SSE 会逐条出现进度。开发者工具的 Network 中，`/events` 在传输期间保持未结束状态，这正是持续响应的表现。支持事件流视图的工具还可以直接查看各条事件。

任务结束时，服务器发出业务约定的 `done` 事件，前端随即调用 `source.close()`。**`done` 只是本文约定的事件名，不是 SSE 内置的结束指令。** 单纯 `res.end()` 会结束这次响应，但对于原生 EventSource，正常结束的响应流也可能触发重新连接，因此有限任务需要明确结束语义。[2]

连接 WebSocket 后，可以观察两类数据：发送聊天文本后收到的 `ack`，以及即使没有发送内容也会出现的服务端状态推送。它们通过同一个 WebSocket 连接传输。这里的 `ack` 仅表示演示服务已经收到并回显文本，不代表消息已经持久化或被其他用户读取。

也可以在另一个终端直接看 SSE 原始数据：

```bash
curl -N http://127.0.0.1:3000/events
```

这里的 `-N` 关闭 curl 自身的输出缓冲，便于观察文本陆续出现。curl 只是显示响应内容，不会替这个实验执行 EventSource 的自动重连逻辑。

示例中还有几个有意保留的设计点：

- 进度使用自定义事件，因此前端监听 `task-progress`，而不是只写 `onmessage`。
- `JSON.stringify()` 与 `JSON.parse()` 是应用的数据约定，协议本身并不强制使用 JSON。
- 连接结束时释放定时器；对 SSE 长响应，清理绑定在 `res` 的 `close` 事件上。[12]
- 演示中的 `retry: 1500` 表示重连等待时间，进度多久产生一次由服务器自己的定时器决定。
- 实验每次连接都新建一次模拟进度，没有读取 `Last-Event-ID` 或持久化任务。重连后进度重新开始，不代表具备断点续传能力。

> 验证环境：Node.js 24.19.0、ws 8.22.0。验证覆盖 SSE 完成和取消、WebSocket 消息收发与主动推送；使用本地协议客户端执行，浏览器脚本通过语法检查。

## 五、AI 流式回答：分清 SSE、EventSource 和 Fetch

一个文本问答接口，完全可以在一次 HTTP 请求中完成这样的交互：客户端先发送完整问题，服务器随后逐段返回回答。

从数据方向看，这很适合“POST 请求 + 持续响应”。如果响应选择 SSE 格式，那么 `data:` 中可以放入一个个文本增量，也可以用不同事件类型表示开始、增量、完成和失败。

### 协议格式与接收 API 是两回事

| 概念                         | 负责什么                                       |
| ---------------------------- | ---------------------------------------------- |
| SSE / `text/event-stream`    | 规定事件流怎样表达，如 `event`、`data`、空行   |
| 原生 `EventSource`           | 发起订阅、解析 SSE、分发事件，并按规范处理重连 |
| `fetch()` + `ReadableStream` | 发出可配置的 HTTP 请求，并逐步读取响应体       |
| SSE 解析库                   | 把逐步收到的文本还原为完整 SSE 事件            |

原生 `EventSource` 的构造参数没有 `method`、`body` 和任意自定义 `headers` 选项。需要用 POST 提交问题，或者携带自定义 `Authorization` 请求头时，可以考虑 Fetch 接收 SSE 格式响应。[3]、[9]

这不是说 SSE 事件格式只能用于 GET。限制来自原生 EventSource 的接口；换成 Fetch 以后，请求更灵活，但需要自行处理事件解析、错误、重试和恢复游标。

### 最常见的错误：把 chunk 当成一条消息

`reader.read()` 返回的是一个响应数据块。这个块可能只有半条事件，也可能包含多条事件；一个 UTF-8 字符也可能横跨两个字节块。网络块和 AI 的 token 同样没有固定的一一对应关系。

例如，同一个合法事件流在读取时可能被分成：

```js
// 用 JavaScript 字符串展示换行与分块。
const chunk1 = 'event: delta\ndata: {"text":"你';
const chunk2 = '好"}\n\nevent: done\ndata: {}\n\n';
```

正确拼接和解析后才得到两个事件：一个 `delta`，一个 `done`。下面这种方式是不成立的：

```js
// 错误示意：一个 chunk 不等于一条完整 JSON 消息。
// JSON.parse(new TextDecoder().decode(value));
```

需要分两步处理：**先正确地增量解码 UTF-8，再按照 SSE 的行与空行规则还原事件。** `TextDecoderStream` 或 `TextDecoder.decode(value, { stream: true })` 解决的是字符解码；它们不会自动解析 `event:`、`data:` 和消息边界。[2]、[3]

### Fetch 接收 SSE 的示例

下面是一个独立客户端例子，仍连接上一节的 `/events`，因此可以直接验证解析结果。先保持 `server.mjs` 运行，再在同一项目目录安装解析库：

```bash
npm install eventsource-parser@3.1.1
```

保存为 `fetch-sse.mjs`：

```js
import { createParser } from 'eventsource-parser';

export async function readSse(url, signal) {
  const response = await fetch(url, { signal });
  let reader;
  try {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const type = response.headers
      .get('content-type')
      ?.split(';')[0]
      .trim()
      .toLowerCase();
    if (type !== 'text/event-stream') throw new Error('响应不是 SSE');
    if (!response.body) throw new Error('响应没有 body');
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let completed = false;
    const parser = createParser({
      onEvent(event) {
        if (completed) return; // 同一块中，done 后的事件不再交给业务处理。
        console.log(`[${event.event || 'message'}] ${event.data}`);
        if (event.event === 'done') completed = true;
      },
    });
    while (!completed) {
      const { value, done } = await reader.read();
      if (done) {
        parser.feed(decoder.decode()); // 刷新解码器，不人为补空行。
        break;
      }
      parser.feed(decoder.decode(value, { stream: true }));
    }
    if (!completed) throw new Error('SSE 流提前结束：未收到 done');
  } finally {
    if (reader) {
      try {
        await reader.cancel();
      } catch {
        /* 保留原来的读取或中止错误。 */
      }
      reader.releaseLock();
    } else if (response.body) {
      await response.body.cancel().catch(() => {});
    }
  }
}

const controller = new AbortController();
// 在浏览器中，可让“停止”按钮调用 controller.abort()。
try {
  await readSse('http://127.0.0.1:3000/events', controller.signal);
} catch (error) {
  console.error(error.name === 'AbortError' ? '已取消 SSE' : error.message);
}
```

在另一个终端执行 `node fetch-sse.mjs`，可以看到与浏览器 EventSource 相同的任务事件。

这里使用解析库处理跨块事件、多行 `data` 等格式问题；解析库本身不负责发起请求和自动重连。[13]

这个例子已在 Node.js 24.19.0、eventsource-parser 3.1.1 下验证，覆盖真实 SSE 接收、中文和 emoji 的 UTF-8 字节拆分、CRLF 与空行拆分、同一数据块包含多个事件，以及提前断流和取消读取。

如果将这种模式用于 AI 问答，客户端请求可以改成类似下面的形式。这是浏览器端请求示意，`controller` 沿用前例中的 AbortController；在 Node.js 中使用时，需要写接口的完整 URL。`/api/chat` 不在前面的演示服务中：

```js
const response = await fetch('/api/chat', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  },
  body: JSON.stringify({
    message: '解释 WebSocket 与 SSE 的区别',
  }),
  signal: controller.signal,
});
```

在带打包工具的前端项目中，也可以把同样的解析逻辑用于浏览器。停止按钮调用 `controller.abort()` 可以取消当前请求，但如果服务器已经启动了模型调用或后台任务，后端还需要将取消信号传递到实际工作，才能停止继续计算。

还要区分“传输结束”和“业务完成”。服务端应约定显式完成事件或终止标记，客户端才能识别正常完成和中途断流。类似 `[DONE]` 的文本是具体接口的约定，不是 SSE 协议自带的关键字。

最后，**Fetch 流式响应不一定是 SSE**。它也可以传纯文本、按行分隔的 JSON 或其他格式。判断依据是服务端输出格式和双方契约，而不是是否调用了 `getReader()`。

## 六、从本地实验到实际项目，需要补齐哪些能力

### 断线重连只恢复通道，业务数据还需要恢复策略

原生 EventSource 在部分网络错误或流结束后会重连；它并不是遇到任何错误都无限重试。主动 `close()` 会停止，服务器也可以通过 `204 No Content` 告知客户端停止连接；不符合规范要求的状态或媒体类型可能使连接直接失败。[2]

`id` 与 `Last-Event-ID` 可以帮助定位恢复位置，但它们不会建立一套可靠消息系统。例如：

1. 客户端已经收到并记录了 `id: 103` 的事件，随后连接断开。
2. 同一个 EventSource 重连时，可以带上 `Last-Event-ID: 103`。
3. 服务端从保存的事件记录中查找并发送 103 之后的消息。
4. 客户端按业务 ID 或序号去重，避免重复应用。

浏览器记录了 ID，也不等于业务逻辑已经成功处理了对应事件。第 3 步必须由服务端实现。如果事件没有保存，客户端带回一个 ID 也无法凭空恢复消息。页面刷新后新建 EventSource，也不能假定旧对象的游标会自动持久保留。[2]

恢复方式还应该符合数据语义：任务进度通常可以直接补一份最新快照；聊天消息、增量操作或审计日志则可能需要补齐历史。重试会重新执行 POST 的系统，还要考虑重复创建任务或重复计费，常见做法是引入请求幂等键或“创建任务”和“订阅任务”分离。

WebSocket 同样需要这些业务设计，另外还要自行实现原生 API 没有提供的自动重连。连接恢复后，重新鉴权、恢复订阅、发送已处理游标，通常比简单地再调用一次构造函数更有用。重试策略可以采用带随机抖动的退避，避免所有客户端同时重连。

### 连接存在，不代表消息一定立刻到达

SSE 出现“服务器明明逐段发送，页面却最后一次性显示”的问题时，建议沿整条链路排查：

| 位置               | 检查什么                                                       |
| ------------------ | -------------------------------------------------------------- |
| 应用代码           | 是否真的逐次写入，事件末尾是否有空行，是否把完整输出算完后才写 |
| 框架与压缩中间件   | 是否收集或缓冲了响应，需要怎样刷新输出                         |
| NGINX / 网关 / CDN | 是否缓冲响应、缓存结果，是否有空闲超时或最长请求时限           |
| 前端读取           | 是否用了等待完整响应的 `response.text()` / `response.json()`   |
| UI 更新            | 是否一直积累数据却没有逐步更新界面                             |

NGINX 场景中，SSE 路径可以考虑关闭 `proxy_buffering`；服务端返回 `X-Accel-Buffering: no` 也可以影响对应的 NGINX 缓冲行为，但它不是所有代理都遵守的通用开关。`flushHeaders()` 只负责让 Node 尽早发送响应头，不能保证整条链路都立即刷新响应体。[10]、[12]

WebSocket 则需要确认代理允许握手与转发。采用 HTTP/1.1 Upgrade 时，相关逐跳头不会被所有代理自动传递，需要按代理文档配置。[11]

如果业务长时间没有数据，可以发送心跳保持活跃：

- SSE 可以定时写入 `: heartbeat\n\n`，浏览器忽略注释内容。
- WebSocket 协议有 Ping/Pong，服务端库可以发送协议 Ping，浏览器协议实现负责响应；浏览器 JavaScript 的原生 `WebSocket` 没有 `.ping()` 和 `.pong()` 方法。[4]、[7]

心跳间隔需要结合实际空闲超时设定。它能够帮助探测连接或避免某些空闲断开，但无法取消平台施加的最长请求时限。

### 鉴权与跨域：不要混用浏览器和 Node 的接口

原生浏览器 `EventSource` 和 `WebSocket` 的构造函数都不接受任意自定义请求头。Node 的 `ws` 客户端支持的选项，不应直接照搬到浏览器。[4]、[6]、[9]

| 情况                           | 需要处理的事情                                                                                 |
| ------------------------------ | ---------------------------------------------------------------------------------------------- |
| 同源 SSE，使用 Cookie 会话     | 服务端验证会话，以及当前用户是否有权订阅对应资源                                               |
| 跨源 EventSource，需要发送凭据 | 配置 `withCredentials: true`，服务端按 CORS 规则允许明确来源与凭据；还受浏览器 Cookie 策略约束 |
| Fetch 携带自定义应用请求头     | 可以在请求选项中配置；跨源时需要相应 CORS 支持                                                 |
| 浏览器连接 WebSocket           | 服务端检查握手来源 `Origin`，并完成身份认证和订阅权限检查                                      |

WebSocket 不使用与 Fetch 相同的 CORS 响应授权机制，不能以为添加 `Access-Control-Allow-Origin` 就完成了它的来源校验。与此同时，`Origin` 也不能替代身份认证，非浏览器客户端可以自行提供这个头。[1]、[4]

实际部署使用 HTTPS / WSS 保护传输，凭据按应用已有认证机制传递，避免默认把长期访问令牌放在 URL 查询字符串中。无论连接怎样建立，每个任务、房间、频道的订阅仍需要资源授权。

### 持续推送之后，还要控制生产速度

假设服务器每秒推送 1,000 条消息，但页面只能处理 100 条，多出来的内容总需要被缓冲、合并、丢弃或暂缓产生。换一种协议并不会自动解决这个问题。

浏览器传统 `WebSocket` 没有 Streams 风格的自动背压接口；发送方可以观察 `bufferedAmount`，但 `send()` 没报错不代表对端已处理消息。原生 EventSource 也没有应用层的暂停/恢复读取接口。[4]、[8]、[14]

Node 侧的 SSE 响应属于可写流：`res.write()` 返回 `false` 时，说明需要考虑等待 `drain` 再继续写入，或者按业务策略限制队列。忽略这一信号，在慢客户端场景下持续生成数据，会增加内存压力。[12]

不同数据应采用不同策略：

- 任务进度、鼠标位置：通常可以合并中间状态，只保留最新值。
- 聊天消息、操作记录：通常要保存并补发，不能随意丢弃。
- AI 文本增量：可以先累计成较小批次，再按可接受的频率更新 UI。

生产环境还应给消息大小、发送队列和连接数设置边界，避免一个慢连接持续占用资源。

### 管理订阅的生命周期与数量

页面卸载、路由切换或用户退出时，需要关闭不再使用的连接。React 等组件框架中，把关闭操作放进副作用清理函数，是避免重复订阅的一种基本做法；用于全应用的连接则更适合放在统一的连接管理层。

不必为每一个进度条各开一条 SSE 连接。可以在一条连接中携带多个任务的事件，通过 `taskId` 分发给不同组件。WebSocket 也可以在一条连接上设计多个业务频道，具体复用方式由应用消息协议决定。

HTTP/1.1 下，浏览器对同一来源的并发连接通常有较低上限，多个长时间 SSE 请求可能占用这些位置。HTTP/2 可在连接中复用流，但并发流数量仍由双方及基础设施限制；不能把它理解成无限连接。具体数值应以目标环境为准。[8]

对于一个普通的任务进度页面，清晰的接口拆分、可靠的结束信号、合理的断线恢复，以及连接释放，通常就能构成一个实用的 SSE 方案。对于持续双向交互的应用，WebSocket 则提供了更直接的消息通道。把通信需求、数据语义和生命周期一起设计，选型才会落到实际收益上。

## 参考资料

以下为规范、浏览器文档和相关项目的一手资料，查阅日期：2026-10-19。

1. [RFC 6455：The WebSocket Protocol][1]——握手、消息、文本与二进制、来源安全模型。
2. [WHATWG HTML：Server-sent events][2]——SSE 格式、EventSource、重连、事件 ID 的规范。
3. [MDN：Using the Fetch API][3]——请求配置、响应流、增量读取与取消请求。
4. [WHATWG：WebSockets Standard][4]——浏览器 WebSocket API、状态、缓冲和 Ping/Pong。
5. [RFC 8441：Bootstrapping WebSockets with HTTP/2][5]——HTTP/2 的 extended CONNECT 机制。
6. [ws 官方项目][6]——Node.js 服务端、消息处理、认证与心跳示例。
7. [MDN：Using server-sent events][7]——事件字段、命名事件、注释和服务端输出。
8. [MDN：EventSource][8]——接口能力、通信方向和连接限制。
9. [MDN：EventSource 构造函数][9]——URL 与 `withCredentials` 参数。
10. [NGINX：HTTP proxy module][10]——代理缓冲与 `X-Accel-Buffering`。
11. [NGINX：WebSocket proxying][11]——WebSocket 握手转发与超时。
12. [Node.js：HTTP API][12]——响应写入、`flushHeaders()`、流事件与背压。
13. [eventsource-parser 官方项目][13]——增量 SSE 解析 API。
14. [MDN：WebSocket API][14]——传统 WebSocket API 的背压限制。

[1]: https://www.rfc-editor.org/rfc/rfc6455.html
[2]: https://html.spec.whatwg.org/multipage/server-sent-events.html
[3]: https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch
[4]: https://websockets.spec.whatwg.org/
[5]: https://www.rfc-editor.org/rfc/rfc8441.html
[6]: https://github.com/websockets/ws
[7]: https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events
[8]: https://developer.mozilla.org/en-US/docs/Web/API/EventSource
[9]: https://developer.mozilla.org/en-US/docs/Web/API/EventSource/EventSource
[10]: https://nginx.org/en/docs/http/ngx_http_proxy_module.html
[11]: https://nginx.org/en/docs/http/websocket.html
[12]: https://nodejs.org/api/http.html
[13]: https://github.com/rexxars/eventsource-parser
[14]: https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API
