/**
 * Utilidades para validar y comprimir imágenes antes de subirlas en Base64
 * hacia Google Apps Script / Google Drive.
 */
(function (global) {
  function readFileAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        resolve(reader.result);
      };
      reader.onerror = function () {
        reject(new Error('No se pudo leer el archivo seleccionado.'));
      };
      reader.readAsDataURL(file);
    });
  }

  function compressImage(file, maxDimension, quality) {
    return new Promise(function (resolve, reject) {
      readFileAsDataUrl(file)
        .then(function (dataUrl) {
          var img = new Image();
          img.onload = function () {
            var width = img.width;
            var height = img.height;

            if (width > maxDimension || height > maxDimension) {
              if (width > height) {
                height = Math.round((height * maxDimension) / width);
                width = maxDimension;
              } else {
                width = Math.round((width * maxDimension) / height);
                height = maxDimension;
              }
            }

            var canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            var ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, width, height);
            ctx.drawImage(img, 0, 0, width, height);

            var compressed = canvas.toDataURL('image/jpeg', quality);
            resolve({
              base64: compressed,
              fileName: file.name.replace(/\.[^.]+$/, '') + '.jpg',
              mimeType: 'image/jpeg'
            });
          };
          img.onerror = function () {
            reject(new Error('La imagen seleccionada está dañada o no es compatible.'));
          };
          img.src = dataUrl;
        })
        .catch(reject);
    });
  }

  async function prepareFileForUpload(file, options) {
    var opts = Object.assign(
      {
        allowPdf: false,
        maxPdfBytes: 4 * 1024 * 1024,
        maxImageDimension: 1400,
        jpegQuality: 0.82
      },
      options || {}
    );

    if (!file) {
      throw new Error('Selecciona un archivo primero.');
    }

    var type = (file.type || '').toLowerCase();
    var isPdf = type === 'application/pdf' || /\.pdf$/i.test(file.name);
    var isImage = type.indexOf('image/') === 0 || /\.(jpe?g|png|webp)$/i.test(file.name);

    if (isPdf) {
      if (!opts.allowPdf) {
        throw new Error('Para la foto del juguete solo se permiten imágenes JPG, PNG o WEBP.');
      }
      if (file.size > opts.maxPdfBytes) {
        throw new Error('El archivo PDF supera el límite de 4 MB.');
      }
      var pdfDataUrl = await readFileAsDataUrl(file);
      return {
        base64: pdfDataUrl,
        fileName: file.name,
        mimeType: 'application/pdf'
      };
    }

    if (!isImage) {
      throw new Error(
        opts.allowPdf
          ? 'Formato no soportado. Selecciona una imagen (JPG, PNG, WEBP) o PDF.'
          : 'Formato no soportado. Selecciona una imagen JPG, PNG o WEBP.'
      );
    }

    return compressImage(file, opts.maxImageDimension, opts.jpegQuality);
  }

  global.ImageUtils = {
    prepareFileForUpload: prepareFileForUpload
  };
})(window);
