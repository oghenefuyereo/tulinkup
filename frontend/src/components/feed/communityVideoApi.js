export async function requestVideo(path, options = {}) {
  const response = await fetch(`/api/community/videos${path}`, {
    credentials: "same-origin",
    cache: "no-store",
    ...options
  });

  const data = await response.json().catch(() => null);

  if (!response.ok || data?.success !== true) {
    const error = new Error(
      data?.message || "Unable to complete video request."
    );
    error.status = response.status;
    throw error;
  }

  return data;
}

export function videoJson(method, body, signal) {
  return {
    method,
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body),
    signal
  };
}

export function uploadVideoFile(url, file, signal, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();

    function abort() {
      xhr.abort();
    }

    function cleanup() {
      signal?.removeEventListener("abort", abort);
    }

    if (signal?.aborted) {
      reject(new DOMException("Cancelled", "AbortError"));
      return;
    }

    xhr.open("PUT", url);
    xhr.withCredentials = false;
    xhr.timeout = 600000;

    xhr.setRequestHeader(
      "Content-Type",
      file.type || "application/octet-stream"
    );

    xhr.upload.onprogress = event => {
      if (event.lengthComputable) {
        onProgress(
          Math.min(100, Math.round(event.loaded / event.total * 100))
        );
      }
    };

    xhr.onload = () => {
      cleanup();

      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error("Upload could not be completed."));
      }
    };

    xhr.onerror = () => {
      cleanup();
      reject(new Error("Video upload connection failed."));
    };

    xhr.ontimeout = () => {
      cleanup();
      reject(new Error("Video upload timed out."));
    };

    xhr.onabort = () => {
      cleanup();
      reject(new DOMException("Cancelled", "AbortError"));
    };

    signal?.addEventListener("abort", abort, { once: true });

    xhr.send(file);
  });
}
