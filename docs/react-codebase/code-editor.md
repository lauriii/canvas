# Drupal Canvas in-browser code editor

```mermaid
flowchart TD
    subgraph jsComponent["JS component"]
        sourceJs[("Source JS<br>(Preact/React)")]
        sourceCss[("Source CSS")]
        compiledJs[("Compiled JS")]
        compiledCss[("Compiled CSS")]
    end
    
    subgraph globalAssetLibrary["Global asset library"]
        globalAssetSourceJs[("Source JS<br>(Class names)")]
        globalAssetSourceCss[("Source CSS<br>(Tailwind config)")]
        globalAssetCompiledJs[("Compiled JS")]
        globalAssetCompiledCss[("Compiled CSS<br>(Compiled Tailwind)")]
    end
    
    %% Flow 1: When Source JS of component is updated
    %% Tailwind CSS class name indexing
    sourceJs --> |"Updated"| indexTailwindCssClasses(["Index Tailwind CSS classes"])
    indexTailwindCssClasses -.-> extractClassNames["Extract class names"]
    extractClassNames --> |"Save class names"| globalAssetSourceJs
    %% JavaScript compilation
    sourceJs --> |"Updated"| compileJavaScript(["Compile JavaScript"])
    compileJavaScript -.-> swcCompiler["SWC compiler"]
    swcCompiler --> |"Save compiled JS"| compiledJs
    
    %% Flow 2: When Source CSS of component is updated
    sourceCss --> |"Updated"| compileCss(["Compile CSS"])
    compileCss -.-> lightningCss["Lightning CSS"]
    lightningCss --> |"Save compiled CSS"| compiledCss
    
    %% Flow 3: When Source CSS of global asset library changes
    globalAssetSourceCss --> |"Updated"| compileTailwindCss(["Compile Tailwind CSS"])
    globalAssetSourceJs --> |"Updated"| compileTailwindCss
    compileTailwindCss -.-> tailwindCssCompiler["Tailwind CSS compiler"]
    tailwindCssCompiler --> |"Save compiled CSS"| globalAssetCompiledCss
    
%% Style definitions
classDef entitySubgraph fill:#ccedf9,stroke:#009cde,stroke-width:2px
classDef sourceProperties fill:#ffc423,stroke:#006aa9,stroke-width:1px
classDef compiledProperties fill:#ccbaf4,stroke:#006aa9,stroke-width:1px
classDef mainProcesses fill:#12285f,stroke:#12285f,stroke-width:2px,color:#fff
classDef steps fill:#009cde,stroke:#009cde,stroke-width:1px,color:#fff

%% Apply styles
class jsComponent,globalAssetLibrary entitySubgraph
class sourceJs,sourceCss,globalAssetSourceJs,globalAssetSourceCss sourceProperties
class compiledJs,compiledCss,globalAssetCompiledJs,globalAssetCompiledCss compiledProperties
class indexTailwindCssClasses,compileJavaScript,compileCss,compileTailwindCss mainProcesses
class extractClassNames,swcCompiler,lightningCss,tailwindCssCompiler steps
```

## Global CSS in Build

Build's **Global CSS** section edits the global asset library without a code
component. It shares the code editor's state and saving:

- `useGetGlobalCss()` loads the library: its auto-save, if any, or else the
  published library. The code editor loads it with the same hook.
- Both edit `globalAssetLibrary` in `codeEditorSlice`, and both save it with
  `useAutoSaveGlobalAssetLibrary()`, to the library's one auto-save entry.
- Each change is written at once to the query cache entry of that auto-save,
  and saved a second after the last change. Saving does not refetch the entry.
  A change still waiting when the view closes is saved right away, after its
  CSS is compiled again: the view compiles a second after a change, so its
  compiled CSS may still be the old one.
- Saves are sent one at a time, in the order they were made, from every view.
- The hook reports a change waiting for its save as saving. Both views put
  that in the code editor's `status.isSaving`, so `selectIsProcessing()` and
  leaving wait for it. The section's "Saving…" and "Saved" show only after
  the first edit.
- Discarding the draft fetches that auto-save again. An open view then follows
  the loaded library, unless it has a change that is not saved yet.
- Publishing it drops the cached published library, which is loaded next.

So going from the section to the code editor's **Global CSS** tab, or back,
opens the latest change, even before it is saved, and an earlier save can't
replace it.
