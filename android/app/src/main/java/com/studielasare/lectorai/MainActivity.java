package com.studielasare.lectorai;

import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.MotionEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.util.Locale;

public class MainActivity extends BridgeActivity {
    private int lastInsetTopPx = 0;
    private int lastInsetRightPx = 0;
    private int lastInsetBottomPx = 0;
    private int lastInsetLeftPx = 0;
    private boolean insetListenerAttached = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(LectorUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
        enableEdgeToEdgeDisplay();
        configureWebViewForReader();
        installEdgeToEdgeInsetForwarder();
    }

    @Override
    public void onResume() {
        super.onResume();
        enableEdgeToEdgeDisplay();
        configureWebViewForReader();
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        enableEdgeToEdgeDisplay();
        Window window = getWindow();
        if (window != null) {
            ViewCompat.requestApplyInsets(window.getDecorView());
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            enableEdgeToEdgeDisplay();
        }
    }

    @Override
    public boolean dispatchGenericMotionEvent(MotionEvent ev) {
        if (super.dispatchGenericMotionEvent(ev)) {
            return true;
        }
        if (ev != null) {
            int action = ev.getActionMasked();
            if (
                action == MotionEvent.ACTION_HOVER_ENTER ||
                action == MotionEvent.ACTION_HOVER_MOVE ||
                action == MotionEvent.ACTION_HOVER_EXIT
            ) {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView != null) {
                    return webView.dispatchGenericMotionEvent(ev) || webView.onHoverEvent(ev);
                }
            }
        }
        return false;
    }

    private void configureWebViewForReader() {
        if (getBridge() == null) {
            return;
        }
        getBridge().executeOnMainThread(() -> {
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView == null) {
                return;
            }
            webView.setFocusable(true);
            webView.setFocusableInTouchMode(true);
            WebSettings settings = webView.getSettings();
            // Let Lector handle adaptive pinch-to-zoom and text wrapping without WebView interference
            settings.setSupportZoom(false);
            settings.setBuiltInZoomControls(false);
            settings.setDisplayZoomControls(false);
            settings.setTextZoom(100);
        });
    }

    private void enableEdgeToEdgeDisplay() {
        Window window = getWindow();
        if (window == null) {
            return;
        }
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);

        View decorView = window.getDecorView();
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(window, decorView);
        if (controller != null) {
            controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            );
            int nightMask = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
            boolean isNightMode = nightMask == Configuration.UI_MODE_NIGHT_YES;
            controller.setAppearanceLightNavigationBars(!isNightMode);
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
            window.setAttributes(lp);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }
    }

    private void installEdgeToEdgeInsetForwarder() {
        if (insetListenerAttached) {
            return;
        }
        Window window = getWindow();
        if (window == null) {
            return;
        }
        insetListenerAttached = true;

        View decorView = window.getDecorView();
        ViewCompat.setOnApplyWindowInsetsListener(decorView, (v, insets) -> {
            Insets bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() |
                WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            boolean imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime());

            // Never push the WebView down from the top status bar or camera cutout.
            v.setPadding(0, 0, 0, imeVisible ? ime.bottom : 0);

            float density = getResources().getDisplayMetrics().density;
            if (density <= 0f) {
                density = 1f;
            }
            lastInsetTopPx = Math.round(bars.top / density);
            lastInsetRightPx = Math.round(bars.right / density);
            lastInsetBottomPx = Math.round(
                (imeVisible ? Math.max(0, bars.bottom - ime.bottom) : bars.bottom) / density
            );
            lastInsetLeftPx = Math.round(bars.left / density);
            lastImeBottomPx = imeVisible ? Math.max(0, Math.round(ime.bottom / density)) : 0;

            injectSafeAreaCssVars();
            return insets;
        });
        ViewCompat.requestApplyInsets(decorView);

        if (getBridge() != null) {
            getBridge().addWebViewListener(new WebViewListener() {
                @Override
                public void onPageCommitVisible(WebView view, String url) {
                    super.onPageCommitVisible(view, url);
                    configureWebViewForReader();
                    injectSafeAreaCssVars();
                }

                @Override
                public void onPageLoaded(WebView webView) {
                    super.onPageLoaded(webView);
                    configureWebViewForReader();
                    injectSafeAreaCssVars();
                }
            });
        }
    }

    private int lastImeBottomPx = 0;

    private void injectSafeAreaCssVars() {
        if (getBridge() == null) {
            return;
        }
        final String js = String.format(
            Locale.US,
            "(function(){var r=document.documentElement;if(!r)return;" +
                "r.style.setProperty('--lector-sat','%dpx');" +
                "r.style.setProperty('--lector-sar','%dpx');" +
                "r.style.setProperty('--lector-sab','%dpx');" +
                "r.style.setProperty('--lector-sal','%dpx');" +
                "r.style.setProperty('--lector-ime','%dpx');" +
                "})();",
            lastInsetTopPx,
            lastInsetRightPx,
            lastInsetBottomPx,
            lastInsetLeftPx,
            lastImeBottomPx
        );
        getBridge().executeOnMainThread(() -> {
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView != null) {
                webView.evaluateJavascript(js, null);
            }
        });
    }
}
