[日本語](#日本語)

# ComfyUI Ming Layer Splitter

**Version 0.9**

Split an illustration, photo, or poster into editable transparent layers with Ming-Image 0.2 Design Layer. The ComfyUI node opens a local editor for previewing and exporting the layers. It also offers optional background removal.

## Install

Run this command from your ComfyUI installation directory, then restart ComfyUI.

```sh
git clone https://github.com/ukr8b3g-cmyk/ComfyUI-Ming-Layer-Splitter.git custom_nodes/ComfyUI-Ming-Layer-Splitter
```

Use a ComfyUI build that supports Ming-Image 0.2 Design Layer. Place the following files under `ComfyUI/models/` or in equivalent locations configured in `extra_model_paths.yaml`.

| Model | Download | Directory |
| --- | --- | --- |
| Diffusion model | [INT8 ConvRot](https://huggingface.co/Comfy-Org/Ming-Image/blob/main/diffusion_models/ming_image_0.2_design_layer_int8_convrot.safetensors) | `diffusion_models/` |
| Text encoder | [Layer W4A8](https://huggingface.co/Comfy-Org/Ming-Image/blob/main/text_encoders/ming_image_0.2_ling_mini_2.0_layer_w4a8.safetensors) | `text_encoders/` |
| VAE | [BF16 VAE](https://huggingface.co/Comfy-Org/Ming-Image/blob/main/vae/ming_image_vae_bf16.safetensors) | `vae/` |

To update a Git installation, run `git pull --ff-only` from `custom_nodes/ComfyUI-Ming-Layer-Splitter/` and restart ComfyUI.

## Use

1. Search the ComfyUI node menu for **Ming Layer Splitter** and add it. Click **Open Ming Layer Splitter**.
2. Drop an image onto the preview. **Original size** is the default. Set the number of layers and click **Split Layers**.
3. Use **Layer instructions** to describe the parts, draw boxes around targets, or choose an editable preset such as **Live2D (11 layers)**. Switching presets can be undone.
4. Use the layer list to toggle visibility or highlight a selected layer. Choose the format and layers to export.

| Format | Export |
| --- | --- |
| PNG | One transparent browser download per layer. Optional PNG auto-save writes directly to the ComfyUI output directory. |
| WebP | One lossless transparent file per layer in the ComfyUI output directory. |
| PSD | One layered file in the ComfyUI output directory. **Compact PSD** crops each layer to its content, preserves its position, and clears alpha values 1–3. |

**Settings → Output folder** accepts an existing subfolder of the ComfyUI output directory. Leave it blank to save directly in that directory. WebP and PSD also use that directory if the specified subfolder is missing.

## Background removal

Click **Remove Background** when you want a transparent cutout. InSPyReNet Base is the default. BEN3 is available in **Settings → Background removal**. The first run asks before setting up the selected runtime or downloading its model. Choose **Original** before splitting if you want the source background as a layer.

## References

- [Ming-Image 0.2 Design Layer](https://huggingface.co/inclusionAI/Ming-Image-0.2-Design-Layer)
- [InSPyReNet / transparent-background](https://github.com/plemeri/transparent-background)
- [BEN3 ComfyUI weights](https://huggingface.co/StudioYebisu-ship-it/BEN3-safetensors-ComfyUI) and included [BEN3](ComfyUI-BEN3-LICENSE.txt) and [DINOv3](DINOV3_LICENSE.md) notices

## 日本語

イラストや写真、ポスターを Ming-Image 0.2 Design Layer で透過レイヤーに分ける ComfyUI カスタムノードです。ノードからローカルの専用画面を開き、レイヤーの確認と書き出し、必要に応じて背景削除ができます。

### 導入

ComfyUIのインストールフォルダーで次のコマンドを実行し、ComfyUIを再起動します。

```sh
git clone https://github.com/ukr8b3g-cmyk/ComfyUI-Ming-Layer-Splitter.git custom_nodes/ComfyUI-Ming-Layer-Splitter
```

Ming-Image 0.2 Design Layer に対応した ComfyUI を使用します。下記の3ファイルを `ComfyUI/models/` 以下、または `extra_model_paths.yaml` で設定した対応フォルダーに置きます。

| モデル | ダウンロード | 配置先 |
| --- | --- | --- |
| 本体 | [INT8 ConvRot](https://huggingface.co/Comfy-Org/Ming-Image/blob/main/diffusion_models/ming_image_0.2_design_layer_int8_convrot.safetensors) | `diffusion_models/` |
| テキストエンコーダー | [Layer W4A8](https://huggingface.co/Comfy-Org/Ming-Image/blob/main/text_encoders/ming_image_0.2_ling_mini_2.0_layer_w4a8.safetensors) | `text_encoders/` |
| VAE | [BF16 VAE](https://huggingface.co/Comfy-Org/Ming-Image/blob/main/vae/ming_image_vae_bf16.safetensors) | `vae/` |

Gitで導入した場合は、`custom_nodes/ComfyUI-Ming-Layer-Splitter/` で `git pull --ff-only` を実行してから ComfyUI を再起動すると更新できます。

### 使い方

1. ComfyUIのノード検索で **Ming Layer Splitter** を追加し、**Ming Layer Splitter を開く** を押します。
2. プレビューに画像をドロップします。初期の処理解像度は **オリジナル** です。レイヤー数を選び、**レイヤーに分ける** を押します。
3. **分け方を指定** では、文章でパーツを指定したり、対象に枠を描いたり、**Live2D向け（11枚）** などのプリセットを選んで編集したりできます。プリセットの切り替えは取り消せます。
4. レイヤー一覧で表示を切り替え、必要なら選択中の範囲を色で確認します。形式と対象レイヤーを選んで書き出します。

| 形式 | 書き出し |
| --- | --- |
| PNG | 透過PNGをレイヤーごとにブラウザーでダウンロード。自動保存をオンにすると ComfyUI の出力先にも保存します。 |
| WebP | 可逆圧縮の透過WebPをレイヤーごとに ComfyUI の出力先へ保存。 |
| PSD | レイヤー付きPSDを1ファイルで ComfyUI の出力先へ保存。**PSDを軽量化** をオンにすると、アルファ値1〜3を透明にして各レイヤーを必要な範囲だけ格納し、位置は保持します。 |

**設定 → 出力フォルダー** では、ComfyUI の出力先にある既存のサブフォルダーを指定できます。空欄のときや、WebP・PSDの指定先が見つからないときは、出力先直下に保存します。

### 背景削除

切り抜きが必要なときに **背景を削除** を押します。標準は InSPyReNet Base で、**設定 → 背景処理** から BEN3 も選べます。初回は実行環境のセットアップやモデルの取得前に確認が出ます。背景もレイヤーとして使いたい場合は、**元画像** を選んで分けます。

### 参考

- [Ming-Image 0.2 Design Layer](https://huggingface.co/inclusionAI/Ming-Image-0.2-Design-Layer)
- [InSPyReNet / transparent-background](https://github.com/plemeri/transparent-background)
- [BEN3のComfyUI用モデル](https://huggingface.co/StudioYebisu-ship-it/BEN3-safetensors-ComfyUI) と同梱の [BEN3](ComfyUI-BEN3-LICENSE.txt)・[DINOv3](DINOV3_LICENSE.md) のライセンス表記
