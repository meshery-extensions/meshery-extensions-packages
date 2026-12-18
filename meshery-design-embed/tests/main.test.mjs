import test from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class MockClassList {
  constructor() {
    this._set = new Set();
  }
  add(...tokens) {
    for (const token of tokens) this._set.add(token);
  }
  remove(...tokens) {
    for (const token of tokens) this._set.delete(token);
  }
  contains(token) {
    return this._set.has(token);
  }
}

class MockNode {
  constructor(nodeType, tagName = "", ownerDocument = null) {
    this.nodeType = nodeType;
    this.tagName = tagName.toUpperCase();
    this.nodeName = this.tagName;
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.childNodes = this.children;
    this.parentNode = null;
    this.classList = new MockClassList();
    this.style = {};
    this._attrs = new Map();
    this._id = "";
    this.textContent = "";
    this.src = "";
    this.async = false;
    this.type = "";
    this.onload = null;
    this.onerror = null;
  }

  get id() {
    return this._id;
  }
  set id(val) {
    this._id = val == null ? "" : String(val);
    this._attrs.set("id", this._id);
  }

  setAttribute(name, value) {
    if (name === "id") {
      this.id = value;
      return;
    }
    this._attrs.set(name, String(value));
  }

  getAttribute(name) {
    if (name === "id") return this._id;
    return this._attrs.get(name) ?? null;
  }

  removeAttribute(name) {
    if (name === "id") this._id = "";
    this._attrs.delete(name);
  }

  appendChild(child) {
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child, ref) {
    if (!ref) return this.appendChild(child);
    if (child.parentNode) {
      child.parentNode.removeChild(child);
    }
    const idx = this.children.indexOf(ref);
    if (idx === -1) {
      return this.appendChild(child);
    }
    child.parentNode = this;
    this.children.splice(idx, 0, child);
    return child;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  replaceChildren(...nodes) {
    for (const child of [...this.children]) {
      child.parentNode = null;
    }
    this.children.length = 0;
    for (const node of nodes) {
      this.appendChild(node);
    }
  }

  contains(target) {
    if (!target) return false;
    if (target === this) return true;
    return this.children.some((child) => child.contains(target));
  }

  addEventListener() {}
  removeEventListener() {}
}

class MockEventTarget {
  constructor() {
    this._listeners = new Map();
  }
  addEventListener(type, listener) {
    if (!this._listeners.has(type)) {
      this._listeners.set(type, new Set());
    }
    this._listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) {
    this._listeners.get(type)?.delete(listener);
  }
  dispatchEvent(event) {
    const set = this._listeners.get(event.type);
    if (!set) return true;
    for (const listener of [...set]) {
      if (typeof listener === "function") {
        listener.call(this, event);
      } else if (listener && typeof listener.handleEvent === "function") {
        listener.handleEvent(event);
      }
    }
    return true;
  }
}

function createMockEnvironment() {
  const target = new MockEventTarget();
  const documentElement = new MockNode(1, "html");
  const head = new MockNode(1, "head");
  const body = new MockNode(1, "body");
  documentElement.appendChild(head);
  documentElement.appendChild(body);

  const findById = (node, id) => {
    if (!id) return null;
    if (node.id === id) return node;
    for (const child of node.children) {
      const found = findById(child, id);
      if (found) return found;
    }
    return null;
  };

  const doc = {
    nodeType: 9,
    baseURI: "https://example.test/app/",
    defaultView: null,
    documentElement,
    head,
    body,
    activeElement: body,
    createElement(tag) {
      return new MockNode(1, tag, doc);
    },
    createElementNS(_ns, tag) {
      return new MockNode(1, tag, doc);
    },
    createTextNode(text) {
      const node = new MockNode(3, "#text", doc);
      node.textContent = String(text);
      return node;
    },
    createComment(text) {
      const node = new MockNode(8, "#comment", doc);
      node.textContent = String(text);
      return node;
    },
    getElementById(id) {
      return findById(documentElement, id);
    },
    addEventListener(type, listener, options) {
      target.addEventListener(type, listener, options);
    },
    removeEventListener(type, listener, options) {
      target.removeEventListener(type, listener, options);
    },
    dispatchEvent(event) {
      return target.dispatchEvent(event);
    },
  };

  class HTMLIFrameElement extends MockNode {}
  const win = {
    document: doc,
    location: { href: doc.baseURI },
    HTMLIFrameElement,
    HTMLElement: MockNode,
    Element: MockNode,
    cy: undefined,
  };
  doc.defaultView = win;

  globalThis.window = win;
  globalThis.document = doc;
  globalThis.Node = MockNode;
  globalThis.HTMLElement = MockNode;
  globalThis.Element = MockNode;
  globalThis.HTMLIFrameElement = HTMLIFrameElement;
  if (typeof globalThis.Event === "undefined") {
    globalThis.Event = class Event {
      constructor(type) {
        this.type = type;
      }
    };
  }

  const mountNode = doc.createElement("div");
  mountNode.id = "root";
  body.appendChild(mountNode);

  return { doc, win, head, body, mountNode, target };
}

function getScripts(body) {
  return body.children.filter((el) => el.tagName === "SCRIPT");
}

function getHeadStyles(head) {
  return head.children.filter((el) => el.tagName === "STYLE");
}

const { default: MesheryDesignEmbed } = await import(
  "../dist/meshery-design-embed.js"
);

test("renders safely when embedId is missing or non-string without invalid CSS selectors", () => {
  for (const badId of [undefined, null, "", 123, {}, Symbol("id")]) {
    const html = renderToStaticMarkup(
      React.createElement(MesheryDesignEmbed, {
        embedScriptSrc: "https://example.test/embed.js",
        embedId: badId,
      })
    );
    assert.ok(!html.includes("<style>"), `unexpected style tag for ${String(badId)}`);
    assert.ok(
      html.includes('href="https://cloud.layer5.io/catalog/content/design/"'),
      "expected empty design UUID fallback in toolbar link"
    );
  }
});

test("omits toolbar when showLogo is false and extracts UUID when prefixed", () => {
  const withLogo = renderToStaticMarkup(
    React.createElement(MesheryDesignEmbed, {
      embedId: "embedded-design-abc-123",
    })
  );
  assert.ok(
    withLogo.includes('href="https://cloud.layer5.io/catalog/content/design/abc-123"')
  );

  const withoutLogo = renderToStaticMarkup(
    React.createElement(MesheryDesignEmbed, {
      embedId: "embedded-design-abc-123",
      showLogo: false,
    })
  );
  assert.ok(!withoutLogo.includes("https://cloud.layer5.io/catalog/content/design/"));
});

test("does not load script for missing or non-string url or embedId", async () => {
  const { body, mountNode } = createMockEnvironment();
  const root = createRoot(mountNode);

  for (const props of [
    { embedScriptSrc: undefined, embedId: "embedded-design-1" },
    { embedScriptSrc: "", embedId: "embedded-design-1" },
    { embedScriptSrc: Symbol("url"), embedId: "embedded-design-1" },
    { embedScriptSrc: {}, embedId: "embedded-design-1" },
    { embedScriptSrc: "embed.js", embedId: undefined },
    { embedScriptSrc: "embed.js", embedId: "" },
    { embedScriptSrc: "embed.js", embedId: Symbol("id") },
    { embedScriptSrc: "embed.js", embedId: {} },
  ]) {
    await act(async () => {
      root.render(React.createElement(MesheryDesignEmbed, props));
    });
    assert.equal(getScripts(body).length, 0);
  }

  await act(async () => {
    root.unmount();
  });
});

test("keeps script across unrelated rerenders and tears down old listener, renderer, styles, and container on reload", async () => {
  const { doc, win, head, body, mountNode } = createMockEnvironment();
  const root = createRoot(mountNode);
  const embedId = "embedded-design-test-1";

  let init1Calls = 0;
  let init2Calls = 0;
  let cy1Destroyed = 0;
  let cy2Destroyed = 0;

  await act(async () => {
    root.render(
      React.createElement(MesheryDesignEmbed, {
        embedScriptSrc: "embedded-design-embed1.js",
        embedId,
      })
    );
  });

  const scripts1 = getScripts(body);
  assert.equal(scripts1.length, 1);
  const script1 = scripts1[0];
  assert.equal(script1.type, "module");
  assert.equal(script1.async, true);

  // Simulate v1 script module registering its anonymous DOMContentLoaded listener before onload.
  doc.addEventListener("DOMContentLoaded", () => {
    init1Calls += 1;
    const container = doc.getElementById(embedId);
    container.classList.add("embed-design-container");
    const canvas = doc.createElement("div");
    canvas.id = `${embedId}-cy`;
    container.appendChild(canvas);
    const style = doc.createElement("style");
    style.textContent = ".v1{}";
    head.appendChild(style);
    win.cy = {
      container: () => canvas,
      destroy: () => {
        cy1Destroyed += 1;
      },
    };
  });

  await act(async () => {
    script1.onload();
  });

  assert.equal(init1Calls, 1);
  assert.equal(getScripts(body).length, 1, "script should remain in DOM after onload");
  assert.equal(getHeadStyles(head).length, 1);
  const container = doc.getElementById(embedId);
  assert.equal(container.children.length, 1);
  assert.equal(container.classList.contains("embed-design-container"), true);

  // Unrelated rerender must keep the same script and not re-run initialization.
  await act(async () => {
    root.render(
      React.createElement(MesheryDesignEmbed, {
        embedScriptSrc: "embedded-design-embed1.js",
        embedId,
        style: { backgroundColor: "white" },
      })
    );
  });
  assert.equal(getScripts(body).length, 1);
  assert.equal(getScripts(body)[0], script1);
  assert.equal(init1Calls, 1);

  // Change embedScriptSrc to v2: previous listener, cy instance, style, and container must be torn down.
  await act(async () => {
    root.render(
      React.createElement(MesheryDesignEmbed, {
        embedScriptSrc: "embedded-design-embed1.js?v=2",
        embedId,
      })
    );
  });

  assert.equal(cy1Destroyed, 1, "previous cytoscape instance should be destroyed");
  assert.equal(getHeadStyles(head).length, 0, "previous injected style should be removed");
  assert.equal(container.children.length, 0, "previous container children should be cleared");
  assert.equal(container.classList.contains("embed-design-container"), false);

  const scripts2 = getScripts(body);
  assert.equal(scripts2.length, 1);
  const script2 = scripts2[0];
  assert.notEqual(script2, script1);

  doc.addEventListener("DOMContentLoaded", () => {
    init2Calls += 1;
    const c = doc.getElementById(embedId);
    c.classList.add("embed-design-container");
    const canvas = doc.createElement("div");
    canvas.id = `${embedId}-cy-v2`;
    c.appendChild(canvas);
    const style = doc.createElement("style");
    style.textContent = ".v2{}";
    head.appendChild(style);
    win.cy = {
      container: () => canvas,
      destroy: () => {
        cy2Destroyed += 1;
      },
    };
  });

  await act(async () => {
    script2.onload();
  });

  assert.equal(init1Calls, 1, "v1 listener must NOT run again on v2 reload");
  assert.equal(init2Calls, 1, "v2 listener should run once");
  assert.equal(container.children.length, 1, "only one embed canvas should exist");
  assert.equal(container.children[0].id, `${embedId}-cy-v2`);
  assert.equal(getHeadStyles(head).length, 1);

  await act(async () => {
    root.unmount();
  });
  assert.equal(cy2Destroyed, 1);
  assert.equal(getScripts(body).length, 0);
  assert.equal(getHeadStyles(head).length, 0);
});

test("cleans up captured container when embedId becomes empty and re-initializes cleanly on cached module remount", async () => {
  const { doc, head, body, mountNode } = createMockEnvironment();
  const root = createRoot(mountNode);
  const embedId = "embedded-design-toggle";
  const scriptUrl = "embedded-design-embed1.js?cached=1";
  let initCalls = 0;

  await act(async () => {
    root.render(
      React.createElement(MesheryDesignEmbed, {
        embedScriptSrc: scriptUrl,
        embedId,
      })
    );
  });

  const script1 = getScripts(body)[0];
  doc.addEventListener("DOMContentLoaded", () => {
    initCalls += 1;
    const c = doc.getElementById(embedId);
    c.classList.add("embed-design-container");
    const canvas = doc.createElement("div");
    canvas.id = `${embedId}-cy`;
    c.appendChild(canvas);
    const style = doc.createElement("style");
    head.appendChild(style);
  });

  await act(async () => {
    script1.onload();
  });
  assert.equal(initCalls, 1);

  const capturedContainer = doc.getElementById(embedId);
  assert.equal(capturedContainer.children.length, 1);

  // Transition embedId -> "": React updates container.id before cleanup runs.
  await act(async () => {
    root.render(
      React.createElement(MesheryDesignEmbed, {
        embedScriptSrc: scriptUrl,
        embedId: "",
      })
    );
  });

  assert.equal(capturedContainer.children.length, 0, "captured container must be cleared even after id becomes empty");
  assert.equal(capturedContainer.classList.contains("embed-design-container"), false);
  assert.equal(getScripts(body).length, 0);
  assert.equal(getHeadStyles(head).length, 0);

  // Restore embedId with the same ES module URL (browser does not re-execute module body).
  await act(async () => {
    root.render(
      React.createElement(MesheryDesignEmbed, {
        embedScriptSrc: scriptUrl,
        embedId,
      })
    );
  });

  const script2 = getScripts(body)[0];
  await act(async () => {
    script2.onload();
  });

  assert.equal(initCalls, 2, "cached module listener should re-run on remount");
  assert.equal(doc.getElementById(embedId).children.length, 1);

  await act(async () => {
    root.unmount();
  });
});

test("serializes concurrent embed loads, scopes cytoscape cleanup, and recovers on script error", async () => {
  const { doc, win, head, body, mountNode } = createMockEnvironment();
  const root = createRoot(mountNode);
  const idA = "embedded-design-a";
  const idB = "embedded-design-b";

  let bDestroyed = 0;

  // Mount two embeds concurrently; the first errors, the second must still load.
  await act(async () => {
    root.render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(MesheryDesignEmbed, {
          key: "a",
          embedScriptSrc: "broken-a.js",
          embedId: idA,
        }),
        React.createElement(MesheryDesignEmbed, {
          key: "b",
          embedScriptSrc: "good-b.js",
          embedId: idB,
        })
      )
    );
  });

  // Only the first script should be appended while it is in flight.
  assert.equal(getScripts(body).length, 1);
  assert.equal(getScripts(body)[0].src, "broken-a.js");

  await act(async () => {
    getScripts(body)[0].onerror();
  });

  // After the first errors, the queued second script should append.
  assert.equal(getScripts(body).length, 2);
  const scriptB = getScripts(body)[1];
  assert.equal(scriptB.src, "good-b.js");

  doc.addEventListener("DOMContentLoaded", () => {
    const c = doc.getElementById(idB);
    c.classList.add("embed-design-container");
    const canvasB = doc.createElement("div");
    canvasB.id = `${idB}-cy`;
    c.appendChild(canvasB);
    const style = doc.createElement("style");
    head.appendChild(style);
    win.cy = {
      container: () => canvasB,
      destroy: () => {
        bDestroyed += 1;
      },
    };
  });

  await act(async () => {
    scriptB.onload();
  });

  assert.equal(doc.getElementById(idB).children.length, 1);

  // Unmounting only embed A (whose script failed) must NOT destroy embed B's window.cy.
  await act(async () => {
    root.render(
      React.createElement(
        React.Fragment,
        null,
        null,
        React.createElement(MesheryDesignEmbed, {
          key: "b",
          embedScriptSrc: "good-b.js",
          embedId: idB,
        })
      )
    );
  });
  assert.equal(bDestroyed, 0, "embed A cleanup must not destroy embed B cytoscape instance");

  await act(async () => {
    root.unmount();
  });
  assert.equal(bDestroyed, 1);
});

test("releases queue and cleans captured styles when initializer throws", async () => {
  const { doc, head, body, mountNode } = createMockEnvironment();
  const root = createRoot(mountNode);
  const idThrow = "embedded-design-throws";
  const idNext = "embedded-design-next";

  await act(async () => {
    root.render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(MesheryDesignEmbed, {
          key: "throw",
          embedScriptSrc: "throwing-embed.js",
          embedId: idThrow,
        }),
        React.createElement(MesheryDesignEmbed, {
          key: "next",
          embedScriptSrc: "next-embed.js",
          embedId: idNext,
        })
      )
    );
  });

  assert.equal(getScripts(body).length, 1);
  const throwingScript = getScripts(body)[0];

  doc.addEventListener("DOMContentLoaded", () => {
    const c = doc.getElementById(idThrow);
    c.classList.add("embed-design-container");
    const style = doc.createElement("style");
    style.textContent = ".before-throw{}";
    head.appendChild(style);
    throw new TypeError("Simulated embed initialization failure");
  });

  await assert.rejects(
    async () => {
      await act(async () => {
        throwingScript.onload();
      });
    },
    { name: "TypeError", message: "Simulated embed initialization failure" }
  );

  // Queue must be released so the next embed loads even after the throw.
  assert.equal(getScripts(body).length, 2);
  const nextScript = getScripts(body)[1];
  assert.equal(nextScript.src, "next-embed.js");

  // Unmount the failed embed: styles injected before the throw must still be removed.
  await act(async () => {
    root.render(
      React.createElement(
        React.Fragment,
        null,
        null,
        React.createElement(MesheryDesignEmbed, {
          key: "next",
          embedScriptSrc: "next-embed.js",
          embedId: idNext,
        })
      )
    );
  });
  assert.equal(getHeadStyles(head).length, 0, "style injected before throw must be cleaned up");

  await act(async () => {
    root.unmount();
  });
});

test("preserves unrelated host DOMContentLoaded listeners across error, success, and cleanup", async () => {
  const { doc, body, mountNode } = createMockEnvironment();
  const root = createRoot(mountNode);
  const embedId = "embedded-design-host";

  let hostOnErrorCalls = 0;
  let hostOnSuccessCalls = 0;
  let embedCalls = 0;

  const hostOnErrorListener = () => {
    hostOnErrorCalls += 1;
  };
  const hostOnSuccessListener = () => {
    hostOnSuccessCalls += 1;
  };

  // 1. Host registers a listener while script is loading, then script errors.
  await act(async () => {
    root.render(
      React.createElement(MesheryDesignEmbed, {
        embedScriptSrc: "failing-host-check.js",
        embedId,
      })
    );
  });

  doc.addEventListener("DOMContentLoaded", hostOnErrorListener);

  await act(async () => {
    getScripts(body)[0].onerror();
  });

  doc.dispatchEvent(new Event("DOMContentLoaded"));
  assert.equal(hostOnErrorCalls, 1, "host listener registered before script error must still run");
  doc.removeEventListener("DOMContentLoaded", hostOnErrorListener);

  // 2. Host registers a listener while a valid embed script loads.
  await act(async () => {
    root.render(
      React.createElement(MesheryDesignEmbed, {
        embedScriptSrc: "valid-host-check.js",
        embedId,
      })
    );
  });

  doc.addEventListener("DOMContentLoaded", hostOnSuccessListener);
  doc.addEventListener("DOMContentLoaded", () => {
    embedCalls += 1;
    const c = doc.getElementById(embedId);
    c.classList.add("embed-design-container");
  });

  await act(async () => {
    getScripts(body)[0].onload();
  });

  assert.equal(embedCalls, 1, "embed listener should run on script onload");
  assert.equal(hostOnSuccessCalls, 0, "host listener must not be fired prematurely by embed onload");

  // Later document DOMContentLoaded still invokes the host listener, and not the scoped embed listener.
  doc.dispatchEvent(new Event("DOMContentLoaded"));
  assert.equal(hostOnSuccessCalls, 1, "host listener must remain registered on document");
  assert.equal(embedCalls, 1, "embed listener must not fire again on unrelated document dispatch");

  await act(async () => {
    root.unmount();
  });
});
