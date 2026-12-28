package com.sibtrack.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.util.ArrayList;

public final class MainActivity extends Activity {
    private static final String ENTRY = BuildConfig.ORIGIN + "/team";
    private WebView page;
    private AlertDialog retry;
    private ValueCallback<Uri[]> upload;
    private BlobDownloads downloads;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        page = new WebView(this);
        page.setFitsSystemWindows(true);
        setContentView(page);
        WebSettings settings = page.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptThirdPartyCookies(page, false);
        downloads = new BlobDownloads(this, page);
        page.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                return !"https".equals(url.getScheme()) ||
                        !BuildConfig.ORIGIN.equals("https://" + url.getEncodedAuthority());
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showRetry();
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame()) showRetry();
            }
        });
        page.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
                if (upload != null) upload.onReceiveValue(null);
                upload = result;
                Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,
                                params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                startActivityForResult(picker, 1);
                return true;
            }
        });
        page.loadUrl(ENTRY);
    }

    private void showRetry() {
        if (isFinishing() || (retry != null && retry.isShowing())) return;
        retry = new AlertDialog.Builder(this).setTitle(R.string.app_name)
                .setMessage("无法打开团队空间，请检查网络后重试。")
                .setPositiveButton("重试", (dialog, which) -> page.loadUrl(ENTRY))
                .setNegativeButton("退出", (dialog, which) -> finish()).setCancelable(false).show();
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == BlobDownloads.SAVE) {
            downloads.save(result == RESULT_OK && data != null ? data.getData() : null);
            return;
        }
        if (request != 1 || upload == null) return;
        ArrayList<Uri> files = new ArrayList<>();
        if (result == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                for (int i = 0; i < data.getClipData().getItemCount(); i++) {
                    files.add(data.getClipData().getItemAt(i).getUri());
                }
            } else if (data.getData() != null) files.add(data.getData());
        }
        files.removeIf(uri -> uri == null || !"content".equals(uri.getScheme()));
        upload.onReceiveValue(files.isEmpty() ? null : files.toArray(new Uri[0]));
        upload = null;
    }

    @Override
    public void onBackPressed() {
        if (page.canGoBack()) page.goBack();
        else moveTaskToBack(true);
    }

    @Override
    protected void onDestroy() {
        if (upload != null) upload.onReceiveValue(null);
        if (retry != null) retry.dismiss();
        page.destroy();
        super.onDestroy();
    }
}
