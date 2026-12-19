import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';
import { useStore } from './state/store';
import { analyze, getSession, importBare, importDng, exportActive, renderActive, renderFull, buildProject, relinkProjectImage, finishProjectRelink } from './services/editor';
import { runPipelineBenchmark } from './services/bench';
import { installRawLabImportBridge } from './services/importBridge';

if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__rawlab = { useStore, analyze, getSession, importBare, importDng, exportActive, renderActive, renderFull, buildProject, relinkProjectImage, finishProjectRelink, bench: runPipelineBenchmark };
}

// camera-console 导出页打开本页时，用 postMessage 接收 DNG 并直接导入。
installRawLabImportBridge({ importDng });

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
