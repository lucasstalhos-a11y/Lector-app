package com.studielasare.lectorai;

import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Looper;
import android.os.SystemClock;
import android.view.InputDevice;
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
    private static final long HOVER_FRAME_THROTTLE_MS = 16L;

    private int lastInsetTopPx = 0;
    private int lastInsetRightPx = 0;
    private int lastInsetBottomPx = 0;
    private int lastInsetLeftPx = 0;
    private boolean insetListenerAttached = false;

    private final int[] webViewScreenLoc = new int[2];
    private long lastHoverSentUptimeMs = 0L;
    private long lastSeenHoverEventTimeMs = -1L;
    private int lastSeenHoverEventAction = -1;
    private boolean lastSeenHoverFromViewLocal = false;
    private boolean hasPendingHoverMove = false;
    private float pendingHoverCssX = 0f;
    private float pendingHoverCssY = 0f;
    private WebView pendingHoverWebView = null;
    private final Runnable flushPendingHoverMoveRunnable = () -> {
        if (!hasPendingHoverMove) {
            return;
        }
        WebView targetWebView = pendingHoverWebView;
        if (targetWebView == null && getBridge() != null) {
            targetWebView = getBridge().getWebView();
        }
        float x = pendingHoverCssX;
        float y = pendingHoverCssY;
        hasPendingHoverMove = false;
        pendingHoverWebView = null;
        if (targetWebView != null) {
            dispatchNativeHoverJs(targetWebView, x, y, "move");
        }
    };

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
    public void onPause() {
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        cancelPendingHoverMove(webView);
        super.onPause();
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
        if (isHoverPointerEvent(ev) && getBridge() != null) {
            WebView webView = getBridge().getWebView();
            if (webView != null) {
                handleNativeHoverEvent(webView, ev, false);
            }
        }
        return super.dispatchGenericMotionEvent(ev);
    }

    private boolean isHoverPointerEvent(MotionEvent ev) {
        if (ev == null) {
            return false;
        }
        int action = ev.getActionMasked();
        if (
            action != MotionEvent.ACTION_HOVER_ENTER &&
            action != MotionEvent.ACTION_HOVER_MOVE &&
            action != MotionEvent.ACTION_HOVER_EXIT
        ) {
            return false;
        }
        boolean fromPointerSource =
            ev.isFromSource(InputDevice.SOURCE_MOUSE) ||
            ev.isFromSource(InputDevice.SOURCE_STYLUS) ||
            ev.isFromSource(InputDevice.SOURCE_TOUCHPAD) ||
            (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                ev.isFromSource(InputDevice.SOURCE_MOUSE_RELATIVE));
        if (fromPointerSource) {
            return true;
        }
        if (ev.getPointerCount() > 0) {
            int toolType = ev.getToolType(0);
            return (
                toolType == MotionEvent.TOOL_TYPE_MOUSE ||
                toolType == MotionEvent.TOOL_TYPE_STYLUS ||
                toolType == MotionEvent.TOOL_TYPE_ERASER
            );
        }
        return false;
    }

    private void cancelPendingHoverMove(WebView webView) {
        hasPendingHoverMove = false;
        if (pendingHoverWebView != null) {
            pendingHoverWebView.removeCallbacks(flushPendingHoverMoveRunnable);
            pendingHoverWebView = null;
        }
        if (webView != null) {
            webView.removeCallbacks(flushPendingHoverMoveRunnable);
        }
    }

    private void handleNativeHoverEvent(WebView webView, MotionEvent ev, boolean isViewLocal) {
        if (webView == null || ev == null) {
            return;
        }
        int action = ev.getActionMasked();
        long eventTime = ev.getEventTime();
        // De-duplicate the immediate dispatchGenericMotionEvent -> OnHoverListener pair for the same event.
        if (
            isViewLocal &&
            !lastSeenHoverFromViewLocal &&
            eventTime == lastSeenHoverEventTimeMs &&
            action == lastSeenHoverEventAction
        ) {
            return;
        }
        lastSeenHoverEventTimeMs = eventTime;
        lastSeenHoverEventAction = action;
        lastSeenHoverFromViewLocal = isViewLocal;

        float localX;
        float localY;
        if (isViewLocal) {
            localX = ev.getX();
            localY = ev.getY();
        } else {
            webView.getLocationOnScreen(webViewScreenLoc);
            localX = ev.getRawX() - webViewScreenLoc[0];
            localY = ev.getRawY() - webViewScreenLoc[1];
        }

        float density = getResources().getDisplayMetrics().density;
        if (density <= 0f) {
            density = 1f;
        }
        float cssX = localX / density;
        float cssY = localY / density;
        if (!Float.isFinite(cssX) || !Float.isFinite(cssY)) {
            return;
        }

        if (action == MotionEvent.ACTION_HOVER_EXIT) {
            cancelPendingHoverMove(webView);
            dispatchNativeHoverJs(webView, cssX, cssY, "exit");
            return;
        }
        if (action == MotionEvent.ACTION_HOVER_ENTER) {
            cancelPendingHoverMove(webView);
            dispatchNativeHoverJs(webView, cssX, cssY, "enter");
            return;
        }

        long nowUptimeMs = SystemClock.uptimeMillis();
        long elapsedMs = nowUptimeMs - lastHoverSentUptimeMs;
        if (elapsedMs >= HOVER_FRAME_THROTTLE_MS || lastHoverSentUptimeMs == 0L) {
            cancelPendingHoverMove(webView);
            dispatchNativeHoverJs(webView, cssX, cssY, "move");
        } else {
            pendingHoverCssX = cssX;
            pendingHoverCssY = cssY;
            pendingHoverWebView = webView;
            if (!hasPendingHoverMove) {
                hasPendingHoverMove = true;
                long delayMs = Math.max(1L, HOVER_FRAME_THROTTLE_MS - elapsedMs);
                webView.postDelayed(flushPendingHoverMoveRunnable, delayMs);
            }
        }
    }

    private void dispatchNativeHoverJs(WebView webView, float cssX, float cssY, String actionName) {
        if (webView == null) {
            return;
        }
        lastHoverSentUptimeMs = SystemClock.uptimeMillis();
        final String js = String.format(
            Locale.US,
            "(function(){window.dispatchEvent(new CustomEvent('lector:native-hover',{detail:{x:%.2f,y:%.2f,action:'%s'}}));})();",
            cssX,
            cssY,
            actionName
        );
        if (Looper.myLooper() == Looper.getMainLooper()) {
            webView.evaluateJavascript(js, null);
        } else if (getBridge() != null) {
            getBridge().executeOnMainThread(() -> {
                WebView currentWebView = getBridge() != null ? getBridge().getWebView() : null;
                if (currentWebView != null) {
                    currentWebView.evaluateJavascript(js, null);
                }
            });
        }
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
            webView.setOnHoverListener((v, event) -> {
                if (isHoverPointerEvent(event)) {
                    handleNativeHoverEvent(webView, event, true);
                }
                return false;
            });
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
