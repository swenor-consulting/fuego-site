# Fuego

Static DGX Spark model guide, speed playback and installation configurator. All assets are local. No package manager, build step, inference service or API key is required.

## Preview

From the repository root run `python3 -m http.server 8080 --bind 127.0.0.1`. Open <http://127.0.0.1:8080/> or <http://127.0.0.1:8080/#sparks=4>. Serve over HTTP so the browser can fetch the JSON catalog. Clipboard access requires localhost or HTTPS.

## Cloudflare Pages

Connect the GitHub repository to a Pages project. Choose `main` for production, no framework, no build command and `.` as the output directory. Leave the root directory at the repository root. After deployment, open a tier link, switch the topology and copy both recipe formats. The site is public if the Pages project is public. Visitors need access to the linked engine repository to clone it.

## Maintenance

Edit `data/catalog.json`. Benchmark entries feed the headline cards, playback, tier results and benchmark links. Preserve units, workload labels and measurement scope. Playback simulates code at measured rates with approximate token boundaries. Fleet figures refer to one replica. Additional Muse prefill and concurrency figures come from the [engine README](https://github.com/swenor-consulting/fuego/blob/02bd2f4ddab14a36d6504a23f3044b7bc23a98ec/README.md).

Recipes follow the [CLI parser](https://github.com/swenor-consulting/fuego/blob/02bd2f4ddab14a36d6504a23f3044b7bc23a98ec/crates/engine/src/main.rs). Recheck commands when the engine changes. DeepSeek uses `serve-ds1214`. Muse uses `serve` with a `tp2` peer on pairs. Its switch or direct link depends on physical cabling and `--addr`. Only the four-rank DeepSeek transport selects a ring through `--topo`.

Run `node --check app.js` and `python3 -m json.tool data/catalog.json >/dev/null`. Check all four counts, both topologies, keyboard navigation, replay, reduced motion and a narrow viewport.

Inter, Space Grotesk and IBM Plex Mono are bundled under their respective SIL Open Font Licenses in `assets/`.
