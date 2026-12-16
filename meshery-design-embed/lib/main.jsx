/* eslint react/prop-types: 0 */
import { useEffect } from "react";
import LogoIcon from "../src/assets/meshery-logo.svg";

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

    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    // script is a module (this is required for module to work
    script.type = "module";

    script.onload = () => {
      // emit DomcontentLoaded event
      // this is required for the module to work
      // as it is dependent on the DOM
      document.dispatchEvent(new Event("DOMContentLoaded"));
    };

    document.body.appendChild(script);

    return () => {
      script.onload = null;
      if (script.parentNode) {
        script.parentNode.removeChild(script);
      }
      const container = document.getElementById(embedId);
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
