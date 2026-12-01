package dev.fairy.companion;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * The assistant pop-up: a card at the bottom of the screen over the app in front, like the phone's own assistant.
 * The assistant button and the wake word open it. It shows the paired phone page in its pop-up mode (`sheet=1`),
 * which listens at once, shows what the owner said and her answer, speaks it, and closes after a quiet moment.
 *
 * The full app opens instead when the phone is not paired yet or the microphone is not allowed yet, because only the
 * full app can ask for those.
 */
public class SheetActivity extends Activity {
    private static final String PREFS = "fairy";
    private static final String PAGE_URL = "pageUrl";

    private WebView web;
    private boolean pageReady;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String url = prefs().getString(PAGE_URL, null);
        if (url == null || checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            openApp(true);
            return;
        }
        Window window = getWindow();
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);

        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUserAgentString(settings.getUserAgentString() + " FairyCompanionApp/1");
        web.addJavascriptInterface(new SheetBridge(), "FairyApp");
        web.setWebViewClient(new SheetClient());
        web.setWebChromeClient(new SheetChrome());
        setContentView(web, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.loadUrl(url + (url.contains("?") ? "&" : "?") + "sheet=1");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // The button or the wake word again while the pop-up shows: listen again.
        if (pageReady)
            listen();
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    private void listen() {
        if (web != null)
            web.evaluateJavascript("window.fairyListen && window.fairyListen()", null);
    }

    /** Opens the full app, and listens there when `listen` is set. */
    private void openApp(boolean listen) {
        Intent intent = new Intent(this, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (listen)
            intent.putExtra(MainActivity.EXTRA_LISTEN, true);
        startActivity(intent);
        finish();
    }

    // While the pop-up shows, the wake word listener lets go of the microphone.
    @Override
    protected void onResume() {
        super.onResume();
        WakeService.paused = true;
        Morning.cacheLocation(this);
    }

    @Override
    protected void onPause() {
        WakeService.paused = false;
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    @Override
    public void finish() {
        super.finish();
        overridePendingTransition(0, android.R.anim.fade_out);
    }

    /** What the pop-up page can ask of the app, as `window.FairyApp`. */
    private class SheetBridge {
        @JavascriptInterface
        public void closeSheet() {
            runOnUiThread(SheetActivity.this::finish);
        }

        @JavascriptInterface
        public void openApp() {
            runOnUiThread(() -> SheetActivity.this.openApp(false));
        }

        @JavascriptInterface
        public void setName(String name) {
            if (name == null || name.trim().isEmpty() || name.equals(prefs().getString(LumiWidget.PREF_NAME, "")))
                return;
            prefs().edit().putString(LumiWidget.PREF_NAME, name.trim()).apply();
            LumiWidget.refresh(SheetActivity.this);
        }

        @JavascriptInterface
        public boolean wakeOn() {
            return prefs().getBoolean(WakeService.PREF_ON, false);
        }
    }

    private class SheetClient extends WebViewClient {
        @Override
        public void onPageFinished(WebView view, String url) {
            if (pageReady)
                return;
            pageReady = true;
            // The page connects first, then the microphone starts.
            view.postDelayed(SheetActivity.this::listen, 400);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri target = request.getUrl();
            String home = prefs().getString(PAGE_URL, "");
            if (home.startsWith("https://" + target.getHost() + "/"))
                return false;
            // Links to other sites open in the browser, and the pop-up closes.
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, target).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            }
            catch (Exception ignored) {
            }
            finish();
            return true;
        }
    }

    private class SheetChrome extends WebChromeClient {
        @Override
        public void onPermissionRequest(PermissionRequest request) {
            // Only the paired page loads here, and the microphone permission was checked at the start.
            runOnUiThread(() -> request.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE }));
        }
    }
}
