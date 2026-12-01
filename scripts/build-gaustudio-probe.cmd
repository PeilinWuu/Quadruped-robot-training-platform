@echo off
call D:\VS2022\VC\Auxiliary\Build\vcvars64.bat
set CUDA_HOME=D:\anaconda\envs\fire_gaussian_win
set CUDA_PATH=D:\anaconda\envs\fire_gaussian_win
set PATH=D:\anaconda\envs\fire_gaussian_win\bin;%PATH%
set DISTUTILS_USE_SDK=1
set TORCH_CUDA_ARCH_LIST=8.9
set MAX_JOBS=2
set NVCC_PREPEND_FLAGS=-allow-unsupported-compiler -D_ALLOW_COMPILER_AND_STL_VERSION_MISMATCH
cd /d "%~dp0..\tmp\gaustudio-reference\submodules\gaustudio-diff-gaussian-rasterization"
D:\anaconda\envs\fire_gaussian_win\python.exe setup.py build_ext --inplace
