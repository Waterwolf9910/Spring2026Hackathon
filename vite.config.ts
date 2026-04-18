import { defineConfig } from "vite"
import vue from "@vitejs/plugin-vue"
import vueJsx from "@vitejs/plugin-vue-jsx"
import vueDevTools from "vite-plugin-vue-devtools"
import tailwindcss from "@tailwindcss/vite"
import path from "path"
import { readFileSync } from "fs"
import { randomFillSync } from "crypto"

let is_dev = process.env.NODE_ENV != "production"
let root = path.resolve(import.meta.dirname, "src");
let out = path.resolve(import.meta.dirname, "dist");
let packageJsonPath = path.resolve(import.meta.dirname, 'package.json')

let createManifest = (resolve: (id: string) => Promise<string> = async () => '') => {
    let manifest: chrome.runtime.ManifestV3 = JSON.parse(readFileSync(path.resolve(import.meta.dirname, 'manifest.json'), 'utf-8'))

    // change required fields here
    if (is_dev) {

    }

    return manifest
}

export default defineConfig({
    plugins: [
        tailwindcss(),
        vue(),
        vueJsx(),
        vueDevTools(),
        (function () {
            let manifest_base: object;
            let deps_id = randomFillSync(Buffer.allocUnsafe(5)).toString('hex') + '-manifest-deps'
            let deps: {[value: string]: string[] /**obj_path */} = {}
            let invalidate = false;
            let key_seperator = '$.'

            let rewriteManifest = (replace: {[path: string | number]: string}) => {
                let manifest = structuredClone(manifest_base)

                for (let obj_paths of Object.values(deps)) {
                    for (let obj_path of obj_paths) {
                        let to_write: any = manifest
                        let _path = obj_path.split(key_seperator)
                        let key_or_index = _path.pop()!
                        for (let subkey of _path) {
                            to_write = to_write[subkey]
                        }
                        to_write[key_or_index] = replace[obj_path]
                    }
                }
                return manifest
            }
            let updateDeps = (obj: any, prev_path: string = '') => {
                if (!prev_path) {
                    deps = {}
                }
                for (let [key, value] of Object.entries(obj)) {
                    switch (typeof value) {
                        case "string": {
                            if (!(value.startsWith("./") || value.startsWith("/") || value.startsWith("@/") || value.startsWith("~/"))) {
                                break;
                            }
                            deps[value] ??= []
                            deps[value].push(prev_path + key)
                            break;
                        }
                        case "object": {
                            updateDeps(value, prev_path + key + key_seperator)
                        }
                        default: {
                            break;
                        }
                    }
                }
                // debugger
            }

            return {
                name: "generate-manifest",
                config: {
                    handler(config, env) {
                        manifest_base = createManifest()
                        updateDeps(manifest_base)
                        return {
                            build: {
                                rolldownOptions: {
                                    input: {
                                        'manifest-deps': deps_id
                                    }
                                }
                            }
                        }
                    },
                    order: 'pre'
                },
                watchChange(id, event) {
                    debugger;
                },
                resolveId: {
                    handler(id, b, c) {
                        if (id == deps_id) {
                            return {
                                id: deps_id + '-resolved.js',
                                external: false,
                                packageJsonPath,
                                invalidate
                            }
                        }
                    }
                },
                load: {
                    handler(id) {
                        if (id == deps_id + '-resolved.js') {
                            let code = Object.keys(deps)
                                .map((v, i) => `import("${v}?no-inline")`)
                                .join('\n') +
                            '\n\n' //+
                            // 'export default {\n' +
                            // Object.keys(deps)
                            //     .map((v, i) => `    import_${i},`).join('\n') +
                            // '\n}'
                            console.log(code)
                            return {
                                moduleType: 'ts',
                                code,
                                invalidate,
                                packageJsonPath,
                            }

                        }
                    },
                    order: 'pre'
                },
                configureServer: (vite_server) => {
                    manifest_base = createManifest()
                    debugger
                    updateDeps(manifest_base)
                    vite_server.middlewares.use((req, res, next) => {
                        if (req.url?.endsWith('manifest.json')) {
                            res.end(rewriteManifest({}))
                            return;
                        }
                        next()
                    })
                },

                generateBundle(outputOptions, bundle, isWrite) {
                    let rewrite: {[key: string]: string} = {}
                    let emitted = Object.entries(bundle).map(v => ({path: v[0], obj: v[1]}))
                    let req_length = Object.keys(deps).length
                    let cur_length = 0
                    for (let data of emitted) {
                        if (req_length == cur_length) {
                            break;
                        }
                        if (data.obj.type == 'asset') {
                            for (let o_file_name of data.obj.originalFileNames) {
                                let replace = deps[o_file_name.replace(/^assets/, '~')]
                                    //.replace(/^src/, '@')]
                                if (!replace) {
                                    continue;
                                }
                                for (let key of replace) {
                                    rewrite[key] = data.obj.fileName
                                }
                                ++cur_length
                                break;
                            }
                            continue
                        } else if (data.obj.type == "chunk") {  
                            if (!data.obj.facadeModuleId) {
                                return;
                            }
                            let replace = deps[data.obj.facadeModuleId!.replace(root, '').replace(/^\/?js/, '@').replace(/\?.*/, '')];
                            if (!replace) {
                                continue;
                            }
                            for (let key of replace) {
                                rewrite[key] = data.obj.fileName
                            }
                            ++cur_length
                        }
                    }
                    this.emitFile({
                        source: JSON.stringify(rewriteManifest(rewrite), null, 2),
                        fileName: 'manifest.json',
                        name: "manifest.json",
                        originalFileName: 'assets/manifest.json',
                        type: 'asset'
                    })
                },
            }
        })()
    ],
    publicDir: 'static',
    build: {
        outDir: out,
        emptyOutDir: true,
        sourcemap: is_dev,
        rolldownOptions: {
            input: {
                popup: "popup.html"
            },
            output: {
                assetFileNames: (asset) =>  ((asset.names.find(v => v.endsWith('css'))) ? 'css/' : 'assets/') + '[name]-[hash][extname]',
                entryFileNames: 'js/[name]-[hash].js',
                chunkFileNames: 'js/chunks/[name]-[hash].js'
            },
        }
    },
    root,
    resolve: {
        alias: {
            "@": path.resolve(root, "js"),
            "~": path.resolve(root, "assets")
        }
    }
})
