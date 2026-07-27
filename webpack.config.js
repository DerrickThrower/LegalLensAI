const path = require('path');
const webpack = require('webpack');
const dotenv = require('dotenv');
const fs = require('fs');

// Optional dev convenience: a .env with REACT_APP_GEMINI_API_KEY seeds the
// settings fallback so developers don't have to open the options page.
// Production users configure their key at runtime via chrome.storage.
const envPath = path.join(__dirname, '.env');
let env = {};
if (fs.existsSync(envPath)) {
  env = dotenv.config({ path: envPath }).parsed || {};
} else if (process.env.REACT_APP_GEMINI_API_KEY) {
  env.REACT_APP_GEMINI_API_KEY = process.env.REACT_APP_GEMINI_API_KEY;
}

module.exports = (cliEnv, argv) => {
  const isProduction = argv.mode === 'production';

  return {
    entry: {
      popup: './src/index.js',
      background: './src/extension/background.js',
      contentScript: './src/extension/contentScript.js',
      options: './src/options/options.js',
    },
    output: {
      filename: '[name].js',
      path: path.resolve(__dirname, 'dist'),
      clean: true,
    },
    // MV3 CSP forbids eval, which webpack's default dev devtool uses.
    devtool: isProduction ? false : 'cheap-module-source-map',
    module: {
      rules: [
        {
          test: /\.(js|jsx)$/,
          exclude: /node_modules/,
          use: { loader: 'babel-loader' },
        },
        {
          test: /\.css$/,
          use: ['style-loader', 'css-loader', 'postcss-loader'],
        },
      ],
    },
    resolve: {
      extensions: ['.js', '.jsx'],
    },
    plugins: [
      new webpack.DefinePlugin({
        'process.env.NODE_ENV': JSON.stringify(isProduction ? 'production' : 'development'),
        'process.env.REACT_APP_GEMINI_API_KEY': JSON.stringify(env.REACT_APP_GEMINI_API_KEY || ''),
      }),
    ],
  };
};
