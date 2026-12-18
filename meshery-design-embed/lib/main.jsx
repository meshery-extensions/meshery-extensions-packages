/* eslint react/prop-types: 0 */
import { useEffect } from "react";
import LogoIcon from "../src/assets/meshery-logo.svg";

const listenersByUrl = new Map();
const pendingLoads = [];
let activeLoad = false;

const resolveScriptUrl = (url) => {
  try {
    return new URL(url, document.baseURI).href;
  } catch {
    return url;
  }
};

const dispatchCapturedListeners = (listeners) => {
  const event = new Event("DOMContentLoaded");
  for (const { listener } of listeners) {
    if (typeof listener === "function") {
      listener.call(document, event);
    } else if (listener && typeof listener.handleEvent === "function") {
      listener.handleEvent(event);
    }
  }
};

const cleanupCytoscape = (container) => {
  if (
    typeof window === "undefined" ||
    !window.cy ||
    typeof window.cy.container !== "function" ||
    !container
  ) {
    return;
  }
  const cyContainer = window.cy.container();
  if (cyContainer && container.contains(cyContainer)) {
    if (typeof window.cy.destroy === "function") {
      window.cy.destroy();
    }
    window.cy = undefined;
  }
};

const drainNextLoad = () => {
  activeLoad = false;
  while (pendingLoads.length > 0) {
    const next = pendingLoads.shift();
    if (next()) {
      break;
    }
  }
};

const useScript = (url, embedId) => {
  useEffect(() => {
    if (
      typeof url !== "string" ||
      !url ||
      typeof embedId !== "string" ||
      !embedId
    ) {
      return;
    }

    const container = document.getElementById(embedId);
    const resolvedUrl = resolveScriptUrl(url);
    const addedStyles = [];
    let cancelled = false;
    let script = null;
    let releaseQueue = null;
    let restoreListenerCapture = null;

    const runWithCapturedStyles = (fn) => {
      const head = document.head;
      const existing = head ? new Set(head.children) : null;
      fn();
      if (head && existing) {
        for (const node of head.children) {
          if (!existing.has(node) && node.tagName === "STYLE") {
            addedStyles.push(node);
          }
        }
      }
    };

    const startLoad = () => {
      if (cancelled) {
        return false;
      }

      activeLoad = true;
      const captured = [];
      const hadOwnAdd = Object.prototype.hasOwnProperty.call(
        document,
        "addEventListener"
      );
      const originalAdd = document.addEventListener;
      let restored = false;

      const interceptedAdd = function (type, listener, options) {
        if (type === "DOMContentLoaded" && listener) {
          captured.push({ listener, options });
          return;
        }
        return originalAdd.call(this, type, listener, options);
      };

      restoreListenerCapture = () => {
        if (restored) return;
        restored = true;
        if (document.addEventListener === interceptedAdd) {
          if (hadOwnAdd) {
            document.addEventListener = originalAdd;
          } else {
            delete document.addEventListener;
          }
        }
      };

      let released = false;
      releaseQueue = () => {
        if (released) return;
        released = true;
        restoreListenerCapture();
        drainNextLoad();
      };

      document.addEventListener = interceptedAdd;

      script = document.createElement("script");
      script.src = url;
      script.async = true;
      // script is a module (this is required for module to work
      script.type = "module";

      script.onload = () => {
        restoreListenerCapture();
        if (!cancelled) {
          if (captured.length > 0) {
            listenersByUrl.set(resolvedUrl, captured);
          }

          const listeners = listenersByUrl.get(resolvedUrl);
          if (listeners && listeners.length > 0) {
            runWithCapturedStyles(() => dispatchCapturedListeners(listeners));
          } else {
            runWithCapturedStyles(() =>
              document.dispatchEvent(new Event("DOMContentLoaded"))
            );
          }
        }
        releaseQueue();
      };

      script.onerror = () => {
        releaseQueue();
      };

      document.body.appendChild(script);
      return true;
    };

    if (!activeLoad) {
      startLoad();
    } else {
      pendingLoads.push(startLoad);
    }

    return () => {
      cancelled = true;
      if (restoreListenerCapture) {
        restoreListenerCapture();
      }
      if (releaseQueue) {
        releaseQueue();
      }
      if (script) {
        script.onload = null;
        script.onerror = null;
        if (script.parentNode) {
          script.parentNode.removeChild(script);
        }
      }
      cleanupCytoscape(container);
      for (const styleNode of addedStyles) {
        if (styleNode.parentNode) {
          styleNode.parentNode.removeChild(styleNode);
        }
      }
      if (container) {
        container.replaceChildren();
        container.classList.remove("embed-design-container");
      }
    };
  }, [url, embedId]);
};

const CustomMesheryToolbar = ({ embedId = "" }) => {
  const extractUUID = (str) => {
    if (typeof str !== "string") return "";
    const prefix = "embedded-design-";
    return str.startsWith(prefix) ? str.slice(prefix.length) : "";
  };

  return (
    <div 
      style={{
        position: 'absolute',
        zIndex: 10,
        right: '1rem',
        bottom: '1rem',
        display: 'block'
      }}
    >
      <a 
        href={`https://cloud.layer5.io/catalog/content/design/${extractUUID(embedId)}`} 
        target="_blank" 
        rel="noopener noreferrer"
        style={{
          padding: '0.5rem 1rem',
          color: '#333',
          borderRadius: '6px',
          textDecoration: 'none'
        }}
      >
       <img 
          src={LogoIcon} 
          alt="Meshery Logo"
        /> 
      </a>
    </div>
  );
};

const MesheryDesignEmbed = ({
  embedScriptSrc,
  embedId,
  style = {},
  showLogo = true,
}) => {
  const safeEmbedId = typeof embedId === "string" ? embedId : "";

  useScript(safeEmbedId ? embedScriptSrc : "", safeEmbedId);

  return (
    <div style={{ position: "relative", width: "100%", height: "30rem", ...style }}>
      {/* CSS Override for hiding original toolbar */}
      {safeEmbedId && (
        <style>
          {`
            #${safeEmbedId} .toolbar,
            #${safeEmbedId} .water-mark {
              display: none;
            }
          `}
        </style>
      )}
      
      <div id={safeEmbedId} style={{ width: "100%", height: "100%" }}></div>
      
      {/* Custom React Component Toolbar */}
      {showLogo && <CustomMesheryToolbar embedId={safeEmbedId} />}
    </div>
  );
};

export default MesheryDesignEmbed;
