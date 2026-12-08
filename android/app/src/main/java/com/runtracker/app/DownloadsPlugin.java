package com.runtracker.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * Save a file the app wrote to its cache into the phone's public Download folder (#220). Uses the
 * MediaStore Downloads collection (Android 10+), which needs no storage permission, and copies in
 * a stream so a large backup is never held in memory. A file there survives an uninstall.
 */
@CapacitorPlugin(name = "Downloads")
public class DownloadsPlugin extends Plugin {

    private static final int BUFFER_BYTES = 64 * 1024;

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q);
        call.resolve(result);
    }

    /**
     * Copy `cacheDir/<cacheName>` to `Download/<fileName>`. Resolves with the name it was saved
     * under: Android picks a new one (such as "name (1).json") when the name is taken.
     */
    @PluginMethod
    public void save(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            call.reject("Saving to Downloads needs Android 10 or newer", "UNSUPPORTED");
            return;
        }
        String cacheName = call.getString("cacheName");
        String fileName = call.getString("fileName");
        String mimeType = call.getString("mimeType", "application/octet-stream");
        if (cacheName == null || fileName == null) {
            call.reject("cacheName and fileName are required");
            return;
        }
        File cacheDir = getContext().getCacheDir();
        File source = new File(cacheDir, cacheName);
        // Only a file directly in the cache folder, never a path that climbs out of it
        if (!cacheDir.equals(source.getParentFile()) || !source.isFile()) {
            call.reject("File not found in the cache", "NOT_FOUND");
            return;
        }

        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
        values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
        // Hidden from other apps until the copy is complete
        values.put(MediaStore.Downloads.IS_PENDING, 1);
        Uri item = resolver.insert(MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values);
        if (item == null) {
            call.reject("Could not create the file in Downloads", "WRITE_FAILED");
            return;
        }

        try (InputStream in = new FileInputStream(source); OutputStream out = resolver.openOutputStream(item)) {
            if (out == null) throw new IOException("No output stream for " + item);
            byte[] buffer = new byte[BUFFER_BYTES];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
        } catch (IOException e) {
            // Leave no half-written file behind
            resolver.delete(item, null, null);
            call.reject("Could not save the file", "WRITE_FAILED", e);
            return;
        }

        ContentValues done = new ContentValues();
        done.put(MediaStore.Downloads.IS_PENDING, 0);
        resolver.update(item, done, null, null);

        String savedAs = fileName;
        try (Cursor cursor = resolver.query(item, new String[] { MediaStore.Downloads.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) savedAs = cursor.getString(0);
        }
        JSObject result = new JSObject();
        result.put("fileName", savedAs);
        call.resolve(result);
    }
}
