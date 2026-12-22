// SPDX-License-Identifier: MPL-2.0
#pragma once
#ifdef _WIN32
#include "../win-pane.hpp"
#include <vulkan/vulkan.h>
#else
#ifndef VK_USE_PLATFORM_XLIB_KHR
#error Define VK_USE_PLATFORM_XLIB_KHR before including vulkan.h
#endif
#include <vulkan/vulkan.h>
#include <X11/Xlib.h>
#include <X11/extensions/shape.h>
#endif
#include <algorithm>
#include <atomic>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <vector>

// The Electron parent owns the input and HTML controls. The Vulkan pane is
// an input-transparent child, with holes cut in its visible region.
struct WindowVK {
  VkSurfaceKHR surface = VK_NULL_HANDLE;
  WindowVK() = default;
  WindowVK(const WindowVK &) = delete;
  WindowVK &operator=(const WindowVK &) = delete;

private:
#ifdef _WIN32
  rk::Pane pane;
#else
  Display *display = nullptr;
  Window child = 0;
#endif
  VkInstance instance = VK_NULL_HANDLE;
  VkPhysicalDevice gpu = VK_NULL_HANDLE;
  VkDevice device = VK_NULL_HANDLE;
  VkQueue queue = VK_NULL_HANDLE;
  VkCommandPool pool = VK_NULL_HANDLE;
  VkCommandBuffer cmd = VK_NULL_HANDLE;
  VkSwapchainKHR swapchain = VK_NULL_HANDLE;
  VkSemaphore ready = VK_NULL_HANDLE;
  VkFence copied = VK_NULL_HANDLE;
  std::vector<VkImage> images;
  std::vector<VkSemaphore> done;
  VkExtent2D extent{};
  VkFilter filter = VK_FILTER_NEAREST;
  uint32_t w = 0, h = 0;
  bool stale = true, mapped = false;

  static void check(VkResult result, const char *action) {
    if (result != VK_SUCCESS)
      throw std::runtime_error(std::string("Vulkan ") + action + " failed (" + std::to_string(result) + ")");
  }
#ifdef _WIN32
  bool alive() {return pane.alive();}
#else
  // X11 requests complete asynchronously. Trap a stale Electron XID only
  // while issuing window requests, and preserve the host's own handler.
  struct XTrap {
    inline static thread_local XTrap *active = nullptr;
    inline static std::atomic<XErrorHandler> previous{nullptr};
    Display *connection;
    bool failed = false;
    static int error(Display *d, XErrorEvent *e) {
      if (active && active->connection == d) {
        active->failed = true;
        return 0;
      }
      auto handler = previous.load();
      return handler ? handler(d, e) : 0;
    }
    explicit XTrap(Display *d) : connection(d) {
      active = this;
      previous = XSetErrorHandler(error);
    }
    ~XTrap() {
      XSetErrorHandler(previous.load());
      active = nullptr;
    }
    bool sync() {
      XSync(connection, False);
      return !failed;
    }
  };

  bool alive() {
    if (!display || !child)
      return false;
    XEvent ev;
    for (int n = XPending(display); n > 0; n--) {
      XNextEvent(display, &ev);
      if (ev.type == DestroyNotify && ev.xdestroywindow.window == child) {
        child = 0;
        mapped = false;
        return false;
      }
    }
    return true;
  }
#endif
  void dropChain() {
    if (!device)
      return;
    for (auto sem : done)
      if (sem)
        vkDestroySemaphore(device, sem, nullptr);
    done.clear();
    images.clear();
    if (swapchain)
      vkDestroySwapchainKHR(device, swapchain, nullptr);
    swapchain = VK_NULL_HANDLE;
    stale = true;
  }
  bool rebuild() {
    check(vkQueueWaitIdle(queue), "wait before resize");
    VkSurfaceCapabilitiesKHR cap{};
    check(vkGetPhysicalDeviceSurfaceCapabilitiesKHR(gpu, surface, &cap), "surface capabilities");
    if (!(cap.supportedUsageFlags & VK_IMAGE_USAGE_TRANSFER_DST_BIT))
      throw std::runtime_error("Vulkan window cannot accept blits");
    extent = cap.currentExtent;
    if (extent.width == UINT32_MAX) {
      extent.width = std::clamp(w, cap.minImageExtent.width, cap.maxImageExtent.width);
      extent.height = std::clamp(h, cap.minImageExtent.height, cap.maxImageExtent.height);
    }
    if (!extent.width || !extent.height)
      return false;
    uint32_t count = 0;
    check(vkGetPhysicalDeviceSurfaceFormatsKHR(gpu, surface, &count, nullptr), "count surface formats");
    if (!count)
      throw std::runtime_error("Vulkan window has no formats");
    std::vector<VkSurfaceFormatKHR> formats(count);
    check(vkGetPhysicalDeviceSurfaceFormatsKHR(gpu, surface, &count, formats.data()), "surface formats");
    VkSurfaceFormatKHR chosen{};
    // KD already supplies display-encoded bytes. Blitting through an sRGB
    // format would apply another transfer curve and brighten the scene.
    for (uint32_t i = 0; i < count; i++) {
      auto f = formats[i];
      if (f.format == VK_FORMAT_UNDEFINED)
        f.format = VK_FORMAT_B8G8R8A8_UNORM;
      if (f.colorSpace != VK_COLOR_SPACE_SRGB_NONLINEAR_KHR ||
          (f.format != VK_FORMAT_B8G8R8A8_UNORM && f.format != VK_FORMAT_R8G8B8A8_UNORM))
        continue;
      VkFormatProperties props{};
      vkGetPhysicalDeviceFormatProperties(gpu, f.format, &props);
      if (props.optimalTilingFeatures & VK_FORMAT_FEATURE_BLIT_DST_BIT) {
        chosen = f;
        break;
      }
    }
    if (chosen.format == VK_FORMAT_UNDEFINED)
      throw std::runtime_error("No Vulkan UNORM window blit format");
    VkSwapchainCreateInfoKHR ci{};
    ci.sType = VK_STRUCTURE_TYPE_SWAPCHAIN_CREATE_INFO_KHR;
    ci.surface = surface;
    ci.minImageCount = cap.minImageCount + 1;
    if (cap.maxImageCount)
      ci.minImageCount = std::min(ci.minImageCount, cap.maxImageCount);
    ci.imageFormat = chosen.format;
    ci.imageColorSpace = chosen.colorSpace;
    ci.imageExtent = extent;
    ci.imageArrayLayers = 1;
    ci.imageUsage = VK_IMAGE_USAGE_TRANSFER_DST_BIT;
    ci.imageSharingMode = VK_SHARING_MODE_EXCLUSIVE;
    ci.preTransform = cap.currentTransform;
    for (auto mode : {VK_COMPOSITE_ALPHA_OPAQUE_BIT_KHR, VK_COMPOSITE_ALPHA_INHERIT_BIT_KHR,
                      VK_COMPOSITE_ALPHA_PRE_MULTIPLIED_BIT_KHR, VK_COMPOSITE_ALPHA_POST_MULTIPLIED_BIT_KHR})
      if (cap.supportedCompositeAlpha & mode) {
        ci.compositeAlpha = mode;
        break;
      }
    ci.presentMode = VK_PRESENT_MODE_FIFO_KHR;
#ifdef _WIN32
    // Electron already paces the game. Avoid blocking its IPC thread behind
    // a second FIFO when the driver supports low-latency presentation.
    uint32_t modeCount = 0;
    check(vkGetPhysicalDeviceSurfacePresentModesKHR(gpu, surface, &modeCount, nullptr), "count present modes");
    std::vector<VkPresentModeKHR> modes(modeCount);
    check(vkGetPhysicalDeviceSurfacePresentModesKHR(gpu, surface, &modeCount, modes.data()), "present modes");
    if (std::find(modes.begin(), modes.end(), VK_PRESENT_MODE_MAILBOX_KHR) != modes.end())
      ci.presentMode = VK_PRESENT_MODE_MAILBOX_KHR;
    else if (std::find(modes.begin(), modes.end(), VK_PRESENT_MODE_IMMEDIATE_KHR) != modes.end())
      ci.presentMode = VK_PRESENT_MODE_IMMEDIATE_KHR;
#endif
    ci.clipped = VK_TRUE;
    ci.oldSwapchain = swapchain;
    VkSwapchainKHR next = VK_NULL_HANDLE;
    VkResult created = vkCreateSwapchainKHR(device, &ci, nullptr, &next);
    dropChain();
    if (created == VK_ERROR_OUT_OF_DATE_KHR)
      return false;
    check(created, "create swapchain");
    swapchain = next;
    check(vkGetSwapchainImagesKHR(device, swapchain, &count, nullptr), "count swapchain images");
    images.resize(count);
    check(vkGetSwapchainImagesKHR(device, swapchain, &count, images.data()), "swapchain images");
    done.resize(count, VK_NULL_HANDLE);
    VkSemaphoreCreateInfo sem{};
    sem.sType = VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO;
    // A presentation wait semaphore is reused only when the presentation
    // engine has returned that same image to the application.
    for (auto &s : done)
      check(vkCreateSemaphore(device, &sem, nullptr, &s), "create present semaphore");
    stale = false;
    return true;
  }

  void blit(VkImage source, uint32_t width, uint32_t height, uint32_t index) {
    check(vkResetCommandPool(device, pool, 0), "reset window commands");
    VkCommandBufferBeginInfo begin{};
    begin.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO;
    begin.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
    check(vkBeginCommandBuffer(cmd, &begin), "begin window commands");
    VkImageMemoryBarrier barrier{};
    barrier.sType = VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER;
    barrier.oldLayout = VK_IMAGE_LAYOUT_UNDEFINED;
    barrier.newLayout = VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL;
    barrier.dstAccessMask = VK_ACCESS_TRANSFER_WRITE_BIT;
    barrier.srcQueueFamilyIndex = barrier.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
    barrier.image = images[index];
    barrier.subresourceRange = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1};
    vkCmdPipelineBarrier(cmd, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT, 0, 0, nullptr,
                         0, nullptr, 1, &barrier);
    VkImageBlit region{};
    region.srcSubresource = region.dstSubresource = {VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1};
    region.srcOffsets[1] = {int32_t(width), int32_t(height), 1};
    region.dstOffsets[1] = {int32_t(extent.width), int32_t(extent.height), 1};
    vkCmdBlitImage(cmd, source, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, images[index],
                   VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &region, filter);
    barrier.oldLayout = VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL;
    barrier.newLayout = VK_IMAGE_LAYOUT_PRESENT_SRC_KHR;
    barrier.srcAccessMask = VK_ACCESS_TRANSFER_WRITE_BIT;
    barrier.dstAccessMask = 0;
    vkCmdPipelineBarrier(cmd, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_BOTTOM_OF_PIPE_BIT, 0, 0,
                         nullptr, 0, nullptr, 1, &barrier);
    check(vkEndCommandBuffer(cmd), "end window commands");
    const VkPipelineStageFlags stage = VK_PIPELINE_STAGE_TRANSFER_BIT;
    VkSubmitInfo submit{};
    submit.sType = VK_STRUCTURE_TYPE_SUBMIT_INFO;
    submit.waitSemaphoreCount = submit.signalSemaphoreCount = 1;
    submit.pWaitSemaphores = &ready;
    submit.pWaitDstStageMask = &stage;
    submit.pSignalSemaphores = &done[index];
    submit.commandBufferCount = 1;
    submit.pCommandBuffers = &cmd;
    check(vkResetFences(device, 1, &copied), "reset window fence");
    check(vkQueueSubmit(queue, 1, &submit, copied), "submit window blit");
  }

public:
#ifdef _WIN32
  void open(VkInstance inst, uintptr_t parent, uint32_t, uint32_t) {
    instance = inst;
    pane.open(parent, L"RKVulkanView");
    w = h = 1;
    VkWin32SurfaceCreateInfoKHR ci{VK_STRUCTURE_TYPE_WIN32_SURFACE_CREATE_INFO_KHR};
    ci.hwnd = pane.child;
    ci.hinstance = reinterpret_cast<HINSTANCE>(GetWindowLongPtrW(pane.child,GWLP_HINSTANCE));
    check(vkCreateWin32SurfaceKHR(instance,&ci,nullptr,&surface),"create Win32 surface");
  }
#else
  void open(VkInstance inst, uint32_t parent, uint32_t width, uint32_t height) {
    if (display || !inst || !parent)
      throw std::runtime_error("Expected an X11 parent window");
    instance = inst;
    display = XOpenDisplay(nullptr);
    if (!display)
      throw std::runtime_error("Cannot open X11 display");
    int major = 0, minor = 0, eventBase = 0, errorBase = 0;
    if (!XShapeQueryExtension(display, &eventBase, &errorBase) ||
        !XShapeQueryVersion(display, &major, &minor) || major < 1 || (major == 1 && minor < 1))
      throw std::runtime_error("X11 SHAPE 1.1 required");
    XWindowAttributes attr{};
    {
      XTrap trap(display);
      if (!XGetWindowAttributes(display, parent, &attr) || !trap.sync())
        throw std::runtime_error("Invalid X11 parent window. Launch Electron with X11 or XWayland.");
      w = std::max(1u, std::min(width, uint32_t(attr.width)));
      h = std::max(1u, std::min(height, uint32_t(attr.height)));
      child = XCreateSimpleWindow(display, parent, 0, 0, w, h, 0, 0, 0);
      XSelectInput(display, child, StructureNotifyMask);
      XShapeCombineRectangles(display, child, ShapeInput, 0, 0, nullptr, 0, ShapeSet, Unsorted);
      if (!trap.sync())
        throw std::runtime_error("Could not create X11 drawing surface");
    }
    VkXlibSurfaceCreateInfoKHR ci{};
    ci.sType = VK_STRUCTURE_TYPE_XLIB_SURFACE_CREATE_INFO_KHR;
    ci.dpy = display;
    ci.window = child;
    check(vkCreateXlibSurfaceKHR(instance, &ci, nullptr, &surface), "create X11 surface");
  }

#endif
  void attach(VkPhysicalDevice physical, VkDevice dev, uint32_t family, VkQueue q) {
    gpu = physical;
    device = dev;
    queue = q;
    VkBool32 supported = VK_FALSE;
    check(vkGetPhysicalDeviceSurfaceSupportKHR(gpu, family, surface, &supported), "window support");
    if (!supported)
      throw std::runtime_error("Selected Vulkan queue cannot present to X11");
    VkFormatProperties props{};
    vkGetPhysicalDeviceFormatProperties(gpu, VK_FORMAT_R8G8B8A8_UNORM, &props);
    if (!(props.optimalTilingFeatures & VK_FORMAT_FEATURE_BLIT_SRC_BIT))
      throw std::runtime_error("Selected Vulkan device cannot blit the game image");
    if (props.optimalTilingFeatures & VK_FORMAT_FEATURE_SAMPLED_IMAGE_FILTER_LINEAR_BIT)
      filter = VK_FILTER_LINEAR;
    VkCommandPoolCreateInfo pi{};
    pi.sType = VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO;
    pi.queueFamilyIndex = family;
    pi.flags = VK_COMMAND_POOL_CREATE_TRANSIENT_BIT;
    check(vkCreateCommandPool(device, &pi, nullptr, &pool), "create window command pool");
    VkCommandBufferAllocateInfo ai{};
    ai.sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO;
    ai.commandPool = pool;
    ai.commandBufferCount = 1;
    ai.level = VK_COMMAND_BUFFER_LEVEL_PRIMARY;
    check(vkAllocateCommandBuffers(device, &ai, &cmd), "allocate window commands");
    VkSemaphoreCreateInfo si{};
    si.sType = VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO;
    check(vkCreateSemaphore(device, &si, nullptr, &ready), "create acquire semaphore");
    VkFenceCreateInfo fi{VK_STRUCTURE_TYPE_FENCE_CREATE_INFO};
    fi.flags = VK_FENCE_CREATE_SIGNALED_BIT;
    check(vkCreateFence(device, &fi, nullptr, &copied), "create window fence");
    rebuild();
  }

  // The first rectangle is x/y/width/height in device pixels. The renderer
  // sends all following holes as child-local left/top/right/bottom edges.
  void bounds(const int32_t *list, size_t count) {
    if (!list || count < 4 || count > 4096 || count % 4)
      throw std::runtime_error("Invalid Vulkan bounds");
    if (!alive())
      return;
#ifdef _WIN32
    pane.bounds(list,count);
    mapped = list[2]>0 && list[3]>0;
    if (mapped && (w!=uint32_t(list[2]) || h!=uint32_t(list[3]))) {
      w=list[2];h=list[3];stale=true;
    }
  }

#else
    XTrap trap(display);
    if (list[2] <= 0 || list[3] <= 0) {
      if (mapped)
        XUnmapWindow(display, child);
      mapped = false;
      if (!trap.sync())
        child = 0;
      return;
    }
    if (list[2] > 32768 || list[3] > 32768)
      throw std::runtime_error("Vulkan bounds too large");
    const int width = list[2], height = list[3];
    std::vector<XRectangle> holes;
    holes.reserve(count / 4 - 1);
    for (size_t i = 4; i < count; i += 4) {
      const int l = std::max(0, list[i]), t = std::max(0, list[i + 1]);
      const int r = std::min(width, list[i + 2]), b = std::min(height, list[i + 3]);
      if (r > l && b > t)
        holes.push_back(
            {short(l), short(t), static_cast<unsigned short>(r - l), static_cast<unsigned short>(b - t)});
    }
    stale = stale || uint32_t(width) != w || uint32_t(height) != h;
    w = uint32_t(width);
    h = uint32_t(height);
    XMoveResizeWindow(display, child, std::clamp(list[0], -32768, 32767), std::clamp(list[1], -32768, 32767),
                      w, h);
    XShapeCombineMask(display, child, ShapeBounding, 0, 0, Pixmap(0), ShapeSet);
    if (!holes.empty())
      XShapeCombineRectangles(display, child, ShapeBounding, 0, 0, holes.data(), int(holes.size()),
                              ShapeSubtract, Unsorted);
    XMapRaised(display, child);
    mapped = trap.sync();
    if (!mapped)
      child = 0;
  }

#endif
  bool show(VkImage source, uint32_t width, uint32_t height) {
    if (!mapped || !alive() || !width || !height)
      return true;
    for (int attempt = 0; attempt < 2; attempt++) {
      // Recycle the command pool and acquire semaphore after the previous
      // blit. The presentation engine may still be displaying the frame.
      check(vkWaitForFences(device, 1, &copied, VK_TRUE, UINT64_MAX), "wait for window copy");
      if (stale && !rebuild())
        continue;
      uint32_t index = 0;
      // Don't wait indefinitely on a minimized Electron window.
      auto result = vkAcquireNextImageKHR(device, swapchain, 50000000, ready, VK_NULL_HANDLE, &index);
      if (result == VK_TIMEOUT || result == VK_NOT_READY)
        return false;
      if (result == VK_ERROR_OUT_OF_DATE_KHR) {
        stale = true;
        continue;
      }
      if (result == VK_ERROR_SURFACE_LOST_KHR && !alive())
        return true;
      if (result != VK_SUBOPTIMAL_KHR)
        check(result, "acquire swapchain image");
      stale = result == VK_SUBOPTIMAL_KHR;
      blit(source, width, height, index);
      VkPresentInfoKHR present{};
      present.sType = VK_STRUCTURE_TYPE_PRESENT_INFO_KHR;
      present.waitSemaphoreCount = 1;
      present.pWaitSemaphores = &done[index];
      present.swapchainCount = 1;
      present.pSwapchains = &swapchain;
      present.pImageIndices = &index;
      result = vkQueuePresentKHR(queue, &present);
      if (result == VK_ERROR_OUT_OF_DATE_KHR) {
        stale = true;
        continue;
      }
      if (result == VK_ERROR_SURFACE_LOST_KHR && !alive())
        return true;
      if (result == VK_SUBOPTIMAL_KHR)
        stale = true;
      else
        check(result, "present window");
      return true;
    }
    return false;
  }

  void close() noexcept {
    if (queue)
      vkQueueWaitIdle(queue);
    dropChain();
    if (copied)
      vkDestroyFence(device, copied, nullptr);
    if (ready)
      vkDestroySemaphore(device, ready, nullptr);
    if (pool)
      vkDestroyCommandPool(device, pool, nullptr);
    if (surface)
      vkDestroySurfaceKHR(instance, surface, nullptr);
#ifdef _WIN32
    pane.close();
#else
    // Closing our private X connection also destroys the child if its
    // Electron parent has not already been torn down.
    if (display) {
      XTrap trap(display);
      XCloseDisplay(display);
    }
#endif
    device = VK_NULL_HANDLE;
    queue = VK_NULL_HANDLE;
    ready = VK_NULL_HANDLE;
    copied = VK_NULL_HANDLE;
    pool = VK_NULL_HANDLE;
    cmd = VK_NULL_HANDLE;
    surface = VK_NULL_HANDLE;
    instance = VK_NULL_HANDLE;
#ifndef _WIN32
    display = nullptr;
    child = 0;
#endif
    mapped = false;
  }
};
