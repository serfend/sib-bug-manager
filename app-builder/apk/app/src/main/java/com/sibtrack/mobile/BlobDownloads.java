package com.sibtrack.mobile;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import android.webkit.DownloadListener;
import android.webkit.URLUtil;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import android.widget.Toast;
import java.io.IOException;
import java.io.OutputStream;

// The system downloader cannot access object URLs from the page's blob store.
final class BlobDownloads implements DownloadListener {
    static final int SAVE = 2;
    private final Activity activity;
    private final WebView page;
    private String pending;

    BlobDownloads(Activity activity, WebView page) {
        this.activity = activity;
        this.page = page;
        page.setDownloadListener(this);
    }

    @Override
    public void onDownloadStart(String url, String agent, String disposition, String mime, long length) {
        if (!url.startsWith("blob:" + BuildConfig.ORIGIN + "/") || pending != null) return;
        // Transfer a one-use reply port only to our own origin. No persistent JavaScript interface.
        String listener = """
            window.addEventListener('message', async function receive(event) {
              if (!event.ports.length || typeof event.data !== 'string' ||
                  !event.data.startsWith('blob:' + location.origin + '/')) return;
              window.removeEventListener('message', receive);
              const port = event.ports[0];
              try {
                const bytes = await (await fetch(event.data)).blob();
                if (bytes.size > 10 * 1024 * 1024) return port.postMessage('');
                const reader = new FileReader();
                reader.onload = () => port.postMessage(reader.result.split(',')[1]);
                reader.onerror = () => port.postMessage('');
                reader.readAsDataURL(bytes);
              } catch { port.postMessage(''); }
            });
            """;
        page.evaluateJavascript(listener, ignored -> {
            WebMessagePort[] ports = page.createWebMessageChannel();
            ports[0].setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                @Override
                public void onMessage(WebMessagePort port, WebMessage reply) {
                    port.close();
                    String data = reply.getData();
                    if (data == null || data.isEmpty() || data.length() > 14 * 1024 * 1024) {
                        failed();
                        return;
                    }
                    if (pending != null || activity.isFinishing()) return;
                    pending = data;
                    String type = mime == null ? "application/octet-stream" : mime.split(";", 2)[0];
                    String name = type.equals("text/csv") ? "SibTrack.csv"
                            : URLUtil.guessFileName(BuildConfig.ORIGIN + "/SibTrack", disposition, type);
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).setType(type)
                            .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE, name);
                    activity.startActivityForResult(intent, SAVE);
                }
            });
            page.postWebMessage(new WebMessage(url, new WebMessagePort[]{ports[1]}), Uri.parse(BuildConfig.ORIGIN));
        });
    }

    void save(Uri uri) {
        String data = pending;
        pending = null;
        if (uri == null || !"content".equals(uri.getScheme()) || data == null) return;
        new Thread(() -> {
            try (OutputStream out = activity.getContentResolver().openOutputStream(uri)) {
                if (out == null) throw new IOException();
                out.write(Base64.decode(data, Base64.DEFAULT));
            } catch (IOException | IllegalArgumentException | SecurityException error) {
                activity.runOnUiThread(this::failed);
            }
        }).start();
    }

    private void failed() {
        Toast.makeText(activity, "无法保存文件，请在浏览器中重试。", Toast.LENGTH_LONG).show();
    }
}
