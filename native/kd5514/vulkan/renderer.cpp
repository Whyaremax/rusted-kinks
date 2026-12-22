// SPDX-License-Identifier: MPL-2.0
// Vulkan renderer for the Rusted Kinks packet stream. The X11 or Win32 window
// is optional so the same pipelines can be checked with a headless GPU.
#ifdef _WIN32
#include "../win-pane.hpp"
#define VK_USE_PLATFORM_WIN32_KHR
#else
#define VK_USE_PLATFORM_XLIB_KHR
#endif
#include <vulkan/vulkan.h>
#include <node_api.h>
#include <algorithm>
#include <array>
#include <cstring>
#include <memory>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <vector>
#include <chrono>
#include "window.hpp"
#include "packets.hpp"
#include "../bc7.h"
#include "../texture-storage.h"
#include "vert.inc"
#include "frag.inc"
namespace {
using namespace std;
using U = uint32_t;
void check(VkResult code, const char *operation) {
  if (code != VK_SUCCESS)
    throw runtime_error(string(operation) + " failed (VkResult " + to_string(code) + ")");
}
#define VK_OK(expr) check((expr), #expr)
void ensure(bool valid, const char *reason) {
  if (!valid)
    throw runtime_error(reason);
}
constexpr VkFormat rgba = VK_FORMAT_R8G8B8A8_UNORM;
constexpr VkImageSubresourceRange whole{VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1};
constexpr VkImageSubresourceLayers baseLayer{VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1};
constexpr U fallbackId = 0xffffffffu;
constexpr U setLimit = 4096;
// Only optimal-tiling images share a block. Live slots are kept until the
// command buffer using them completes, including when an ID is replaced.
struct Block {
  VkDevice device{};
  VkDeviceMemory memory{};
  VkDeviceSize stride{};
  U type{};
  vector<bool> live;
  ~Block() {
    if (memory)
      vkFreeMemory(device, memory, nullptr);
  }
};
struct Texture {
  VkDevice device{};
  VkImage image{};
  VkImageView view{};
  VkFramebuffer fb{};
  shared_ptr<Block> block;
  U slot{};
  uint64_t descriptorEpoch = 0;
  VkDescriptorSet cached[2]{};
  VkImageLayout layout = VK_IMAGE_LAYOUT_UNDEFINED;
  U w{}, h{};
  U fullWidth{}, fullHeight{}, left{}, top{};
  bool compressed = false, solid = false, atlas = false;
  rk::Channels channels = rk::RGBA;
  bool packed() const { return compressed || solid || channels != rk::RGBA; }
  U stride() const { return compressed ? 1 : channels == rk::RGBA ? 4 : channels == rk::GrayAlpha ? 2 : 1; }
  uint64_t saved() const { return packed() ? 0 : uint64_t(fullWidth) * fullHeight * 4 - bytes(); }
  uint64_t bytes() const { return solid ? 4 : uint64_t(w) * h * stride(); }
  uint64_t packedSavings() const { return uint64_t(w) * h * 4 - bytes(); }
  ~Texture() {
    if (fb)
      vkDestroyFramebuffer(device, fb, nullptr);
    if (view)
      vkDestroyImageView(device, view, nullptr);
    if (image)
      vkDestroyImage(device, image, nullptr);
    if (block)
      block->live[slot] = false;
  }
};
struct Storage {
  VkDevice device{};
  VkBuffer buffer{};
  VkDeviceMemory memory{};
  unsigned char *ptr{};
  VkDeviceSize capacity{}, used{};
  ~Storage() {
    if (ptr)
      vkUnmapMemory(device, memory);
    if (buffer)
      vkDestroyBuffer(device, buffer, nullptr);
    if (memory)
      vkFreeMemory(device, memory, nullptr);
  }
};
struct Slice {
  VkBuffer buffer;
  VkDeviceSize offset;
  unsigned char *ptr;
};
struct Batch {
  U src = 0, blend = 0, light = 0, fog = 0, count = 0;
  bool linear = false, masked = false, simple = true;
  VkDescriptorSet set{};
  VkBuffer buffer{};
  VkDeviceSize offset{};
};
// One slot can stay in flight while the caller encodes the next packet.
// All command resources and the images retired by a packet share its fence.
struct Submission {
  VkCommandPool commands{};
  VkCommandBuffer cb{};
  VkFence rendered{};
  VkDescriptorPool descriptors{};
  U sets = 0;
  bool pending = false;
  vector<unique_ptr<Texture>> retired;
  vector<unique_ptr<Storage>> arenas;
};
class Renderer {
  VkInstance instance{};
  VkPhysicalDevice physical{};
  VkPhysicalDeviceProperties props{};
  VkPhysicalDeviceMemoryProperties memory{};
  VkDevice device{};
  VkQueue queue{};
  U family = 0;
  WindowVK window;
  bool graphical = false;
  static constexpr auto bcFormat = VK_FORMAT_BC7_UNORM_BLOCK;
  static constexpr auto sourceUsage = VK_IMAGE_USAGE_SAMPLED_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
  bool bc7 = false, bc7Supported = false;
  VkImageFormatProperties bcLimits{}, grayLimits{}, pairLimits{};
  uint64_t bc7BytesSaved = 0, bc7Textures = 0, storageSaved = 0, compactTextures = 0;
  Submission slot, latest;
  VkPipeline bound{};
  uint64_t epoch = 1, descriptorHits = 0, fenceWaits = 0, spriteDraws = 0;
  VkRenderPass pass{};
  VkSampler samplers[2]{};
  VkDescriptorSetLayout setLayout{};
  VkPipelineLayout layout{};
  VkPipeline pipelines[10]{};
  VkShaderModule shaders[2]{};
  bool recording = false, inPass = false;
  Texture *dest = nullptr;
  VkRect2D region{};
  Batch batch;
  unordered_map<U, unique_ptr<Texture>> images;
  vector<unique_ptr<Texture>> retired;
  VkDeviceSize alignment = 256;
  U memoryType(U mask, VkMemoryPropertyFlags flags) const {
    for (U i = 0; i < memory.memoryTypeCount; i++)
      if ((mask & (1u << i)) && (memory.memoryTypes[i].propertyFlags & flags) == flags)
        return i;
    throw runtime_error("No suitable Vulkan memory type");
  }
  void initDevice(uintptr_t parent, U width, U height) {
    VkApplicationInfo app{VK_STRUCTURE_TYPE_APPLICATION_INFO};
    app.pApplicationName = "Rusted Kinks";
    app.apiVersion = VK_API_VERSION_1_1;
    VkInstanceCreateInfo create{VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO};
    create.pApplicationInfo = &app;
#ifdef _WIN32
    const char *exts[] = {VK_KHR_SURFACE_EXTENSION_NAME, VK_KHR_WIN32_SURFACE_EXTENSION_NAME};
#else
    const char *exts[] = {VK_KHR_SURFACE_EXTENSION_NAME, VK_KHR_XLIB_SURFACE_EXTENSION_NAME};
#endif
    graphical = parent != 0;
    if (graphical) {
      create.enabledExtensionCount = 2;
      create.ppEnabledExtensionNames = exts;
    }
    VK_OK(vkCreateInstance(&create, nullptr, &instance));
    if (graphical)
      window.open(instance, parent, width, height);
    U n = 0;
    VK_OK(vkEnumeratePhysicalDevices(instance, &n, nullptr));
    vector<VkPhysicalDevice> devices(n);
    VK_OK(vkEnumeratePhysicalDevices(instance, &n, devices.data()));
    int score = -1;
    for (auto gpu : devices) {
      VkPhysicalDeviceProperties p;
      vkGetPhysicalDeviceProperties(gpu, &p);
      if (p.apiVersion < VK_API_VERSION_1_1 || max(width, height) > p.limits.maxImageDimension2D)
        continue;
      VkFormatProperties fmt;
      vkGetPhysicalDeviceFormatProperties(gpu, rgba, &fmt);
      if (graphical && !(fmt.optimalTilingFeatures & VK_FORMAT_FEATURE_BLIT_SRC_BIT))
        continue;
      U num = 0;
      vkGetPhysicalDeviceQueueFamilyProperties(gpu, &num, nullptr);
      vector<VkQueueFamilyProperties> families(num);
      vkGetPhysicalDeviceQueueFamilyProperties(gpu, &num, families.data());
      for (U i = 0; i < num; i++) {
        if (!(families[i].queueFlags & VK_QUEUE_GRAPHICS_BIT))
          continue;
        if (graphical) {
          VkBool32 ok = false;
          if (vkGetPhysicalDeviceSurfaceSupportKHR(gpu, i, window.surface, &ok) != VK_SUCCESS || !ok)
            continue;
        }
        int weight = p.deviceType == VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU     ? 3
                     : p.deviceType == VK_PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU ? 2
                     : p.deviceType == VK_PHYSICAL_DEVICE_TYPE_CPU            ? 0
                                                                              : 1;
        if (weight > score) {
          props = p;
          physical = gpu;
          family = i;
          score = weight;
        }
      }
    }
    ensure(physical, "No Vulkan 1.1 adapter with the required presentation support");
    vkGetPhysicalDeviceMemoryProperties(physical, &memory);
    alignment = max<VkDeviceSize>(16, props.limits.minUniformBufferOffsetAlignment);
    float priority = 1;
    VkDeviceQueueCreateInfo qi{VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO};
    qi.queueFamilyIndex = family;
    qi.queueCount = 1;
    qi.pQueuePriorities = &priority;
    VkDeviceCreateInfo di{VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO};
    di.queueCreateInfoCount = 1;
    di.pQueueCreateInfos = &qi;
    const char *swap = VK_KHR_SWAPCHAIN_EXTENSION_NAME;
    if (graphical) {
      di.enabledExtensionCount = 1;
      di.ppEnabledExtensionNames = &swap;
    }
    // A packed upload can later become a target. Promotion samples its
    // swizzled view into RGBA8, so only filtering and upload support matter.
    auto supported = [&](VkFormat format, VkImageFormatProperties &limits) {
      VkFormatProperties info{};
      vkGetPhysicalDeviceFormatProperties(physical, format, &info);
      constexpr VkFormatFeatureFlags needed = VK_FORMAT_FEATURE_SAMPLED_IMAGE_BIT |
                                              VK_FORMAT_FEATURE_SAMPLED_IMAGE_FILTER_LINEAR_BIT |
                                              VK_FORMAT_FEATURE_TRANSFER_DST_BIT;
      return (info.optimalTilingFeatures & needed) == needed &&
             vkGetPhysicalDeviceImageFormatProperties(physical, format, VK_IMAGE_TYPE_2D,
                                                      VK_IMAGE_TILING_OPTIMAL, sourceUsage, 0,
                                                      &limits) == VK_SUCCESS;
    };
    VkPhysicalDeviceFeatures features{};
    vkGetPhysicalDeviceFeatures(physical, &features);
    bc7Supported = features.textureCompressionBC && supported(bcFormat, bcLimits);
    if (!supported(VK_FORMAT_R8_UNORM, grayLimits))
      grayLimits = {};
    if (!supported(VK_FORMAT_R8G8_UNORM, pairLimits))
      pairLimits = {};
    bc7 = bc7 && bc7Supported;
    VkPhysicalDeviceFeatures enabled{};
    enabled.textureCompressionBC = bc7;
    di.pEnabledFeatures = &enabled;
    VK_OK(vkCreateDevice(physical, &di, nullptr, &device));
    vkGetDeviceQueue(device, family, 0, &queue);
    if (graphical)
      window.attach(physical, device, family, queue);
    for (auto *s : {&slot, &latest}) {
      VkCommandPoolCreateInfo pool{VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO};
      pool.queueFamilyIndex = family;
      VK_OK(vkCreateCommandPool(device, &pool, nullptr, &s->commands));
      VkCommandBufferAllocateInfo ai{VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO};
      ai.commandPool = s->commands;
      ai.commandBufferCount = 1;
      VK_OK(vkAllocateCommandBuffers(device, &ai, &s->cb));
      VkFenceCreateInfo fi{VK_STRUCTURE_TYPE_FENCE_CREATE_INFO};
      VK_OK(vkCreateFence(device, &fi, nullptr, &s->rendered));
    }
  }
  static constexpr U aaId = 0xfffffffeu; // outside the packet ID range
  static constexpr auto usage = VK_IMAGE_USAGE_TRANSFER_SRC_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT |
                                VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT | VK_IMAGE_USAGE_SAMPLED_BIT;
  VkRenderPass msPass{};
  VkPipeline msPipelines[8]{};
  U msaaMask = 1, maxSide = 0, grid = 1, samples = 1, requested = 1;
  VkDeviceSize aaBytes = 0;
  void selectAA(U w, U h, U n, U side) {
    VkImageFormatProperties fmt{};
    VK_OK(vkGetPhysicalDeviceImageFormatProperties(physical, rgba, VK_IMAGE_TYPE_2D, VK_IMAGE_TILING_OPTIMAL,
                                                   usage, 0, &fmt));
    const auto &limits = props.limits;
    maxSide = min({fmt.maxExtent.width, fmt.maxExtent.height, limits.maxFramebufferWidth,
                   limits.maxFramebufferHeight, limits.maxViewportDimensions[0],
                   limits.maxViewportDimensions[1], U(limits.viewportBoundsRange[1])});
    msaaMask = fmt.sampleCounts & limits.framebufferColorSampleCounts;
    VkPhysicalDeviceMaintenance3Properties caps{VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_MAINTENANCE_3_PROPERTIES};
    VkPhysicalDeviceProperties2 properties{VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_PROPERTIES_2};
    properties.pNext = &caps;
    vkGetPhysicalDeviceProperties2(physical, &properties);
    U count = 0;
    VK_OK(vkEnumerateDeviceExtensionProperties(physical, nullptr, &count, nullptr));
    vector<VkExtensionProperties> extensions(count);
    VK_OK(vkEnumerateDeviceExtensionProperties(physical, nullptr, &count, extensions.data()));
    bool budget = any_of(extensions.begin(), extensions.end(), [](const auto &ext) {
      return strcmp(ext.extensionName, VK_EXT_MEMORY_BUDGET_EXTENSION_NAME) == 0;
    });
    VkPhysicalDeviceMemoryBudgetPropertiesEXT mem{
        VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_MEMORY_BUDGET_PROPERTIES_EXT};
    VkPhysicalDeviceMemoryProperties2 mp{VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_MEMORY_PROPERTIES_2};
    if (budget)
      mp.pNext = &mem;
    vkGetPhysicalDeviceMemoryProperties2(physical, &mp);
    VkDeviceSize available = 0;
    for (U i = 0; i < memory.memoryHeapCount; i++) {
      if (!(memory.memoryHeaps[i].flags & VK_MEMORY_HEAP_DEVICE_LOCAL_BIT))
        continue;
      const auto bytes =
          budget ? mem.heapBudget[i] - min(mem.heapBudget[i], mem.heapUsage[i]) : memory.memoryHeaps[i].size;
      available = max(available, bytes);
    }
    aaBytes = min({fmt.maxResourceSize, caps.maxMemoryAllocationSize, available - available / 4});
    requested = n * side * side;
    const auto base = VkDeviceSize(w) * h * 4;
    while (n > 1 && (!(msaaMask & n) || base * n > aaBytes))
      n /= 2;
    while (side > 1 && (max(w, h) * side > maxSide || base * side * side > aaBytes))
      --side;
    samples = n;
    grid = side;
  }
  void initPass() {
    VkAttachmentDescription color{};
    color.format = rgba;
    color.samples = VK_SAMPLE_COUNT_1_BIT;
    color.loadOp = VK_ATTACHMENT_LOAD_OP_LOAD;
    color.storeOp = VK_ATTACHMENT_STORE_OP_STORE;
    color.stencilLoadOp = VK_ATTACHMENT_LOAD_OP_DONT_CARE;
    color.stencilStoreOp = VK_ATTACHMENT_STORE_OP_DONT_CARE;
    color.initialLayout = color.finalLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL;
    VkAttachmentReference ref{0, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL};
    VkSubpassDescription sub{};
    sub.colorAttachmentCount = 1;
    sub.pColorAttachments = &ref;
    VkRenderPassCreateInfo info{VK_STRUCTURE_TYPE_RENDER_PASS_CREATE_INFO};
    info.attachmentCount = 1;
    info.pAttachments = &color;
    info.subpassCount = 1;
    info.pSubpasses = &sub;
    VK_OK(vkCreateRenderPass(device, &info, nullptr, &pass));
    if (samples > 1) {
      color.samples = VkSampleCountFlagBits(samples);
      VK_OK(vkCreateRenderPass(device, &info, nullptr, &msPass));
    }
    VkDescriptorSetLayoutBinding bindings[5]{};
    for (U i = 0; i < 5; i++) {
      bindings[i].binding = i;
      bindings[i].descriptorCount = i == 3 ? 4 : 1;
      bindings[i].descriptorType =
          i == 4 ? VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER : VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER;
      bindings[i].stageFlags = VK_SHADER_STAGE_FRAGMENT_BIT;
    }
    VkDescriptorSetLayoutCreateInfo si{VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO};
    si.bindingCount = 5;
    si.pBindings = bindings;
    VK_OK(vkCreateDescriptorSetLayout(device, &si, nullptr, &setLayout));
    VkDescriptorPoolSize sizes[] = {{VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, 7 * setLimit},
                                    {VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER, setLimit}};
    VkDescriptorPoolCreateInfo pool{VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO};
    pool.maxSets = setLimit;
    pool.poolSizeCount = 2;
    pool.pPoolSizes = sizes;
    for (auto *s : {&slot, &latest})
      VK_OK(vkCreateDescriptorPool(device, &pool, nullptr, &s->descriptors));
    VkPipelineLayoutCreateInfo li{VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO};
    li.setLayoutCount = 1;
    li.pSetLayouts = &setLayout;
    VK_OK(vkCreatePipelineLayout(device, &li, nullptr, &layout));
    for (U i = 0; i < 2; i++) {
      VkSamplerCreateInfo sm{VK_STRUCTURE_TYPE_SAMPLER_CREATE_INFO};
      sm.magFilter = sm.minFilter = i ? VK_FILTER_LINEAR : VK_FILTER_NEAREST;
      sm.addressModeU = sm.addressModeV = sm.addressModeW = VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE;
      VK_OK(vkCreateSampler(device, &sm, nullptr, &samplers[i]));
    }
  }
  void initPipelines() {
    VkPipelineShaderStageCreateInfo stage[2]{};
    for (U i = 0; i < 2; i++) {
      VkShaderModuleCreateInfo sh{VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO};
      sh.codeSize = i ? sizeof(frag) : sizeof(vert);
      sh.pCode = i ? frag : vert;
      VK_OK(vkCreateShaderModule(device, &sh, nullptr, &shaders[i]));
      stage[i].sType = VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO;
      stage[i].stage = i ? VK_SHADER_STAGE_FRAGMENT_BIT : VK_SHADER_STAGE_VERTEX_BIT;
      stage[i].module = shaders[i];
      stage[i].pName = "main";
    }
    VkVertexInputBindingDescription binding{0, 112, VK_VERTEX_INPUT_RATE_INSTANCE};
    VkVertexInputAttributeDescription attributes[7]{};
    for (U i = 0; i < 7; i++)
      attributes[i] = {i, 0, VK_FORMAT_R32G32B32A32_SFLOAT, i * 16};
    VkPipelineVertexInputStateCreateInfo vertex{VK_STRUCTURE_TYPE_PIPELINE_VERTEX_INPUT_STATE_CREATE_INFO};
    vertex.vertexBindingDescriptionCount = 1;
    vertex.pVertexBindingDescriptions = &binding;
    vertex.vertexAttributeDescriptionCount = 7;
    vertex.pVertexAttributeDescriptions = attributes;
    VkPipelineInputAssemblyStateCreateInfo assembly{
        VK_STRUCTURE_TYPE_PIPELINE_INPUT_ASSEMBLY_STATE_CREATE_INFO};
    assembly.topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_STRIP;
    VkPipelineViewportStateCreateInfo viewport{VK_STRUCTURE_TYPE_PIPELINE_VIEWPORT_STATE_CREATE_INFO};
    viewport.viewportCount = viewport.scissorCount = 1;
    VkPipelineRasterizationStateCreateInfo raster{VK_STRUCTURE_TYPE_PIPELINE_RASTERIZATION_STATE_CREATE_INFO};
    raster.lineWidth = 1;
    VkPipelineMultisampleStateCreateInfo ms{VK_STRUCTURE_TYPE_PIPELINE_MULTISAMPLE_STATE_CREATE_INFO};
    ms.rasterizationSamples = VK_SAMPLE_COUNT_1_BIT;
    VkPipelineColorBlendAttachmentState blend{};
    blend.colorWriteMask = 15;
    blend.blendEnable = VK_TRUE;
    blend.srcAlphaBlendFactor = VK_BLEND_FACTOR_ONE;
    blend.dstAlphaBlendFactor = VK_BLEND_FACTOR_ONE_MINUS_SRC_ALPHA;
    VkPipelineColorBlendStateCreateInfo colors{VK_STRUCTURE_TYPE_PIPELINE_COLOR_BLEND_STATE_CREATE_INFO};
    colors.attachmentCount = 1;
    colors.pAttachments = &blend;
    VkDynamicState dyn[] = {VK_DYNAMIC_STATE_VIEWPORT, VK_DYNAMIC_STATE_SCISSOR};
    VkPipelineDynamicStateCreateInfo dynamic{VK_STRUCTURE_TYPE_PIPELINE_DYNAMIC_STATE_CREATE_INFO};
    dynamic.dynamicStateCount = 2;
    dynamic.pDynamicStates = dyn;
    VkGraphicsPipelineCreateInfo p{VK_STRUCTURE_TYPE_GRAPHICS_PIPELINE_CREATE_INFO};
    p.stageCount = 2;
    p.pStages = stage;
    p.pVertexInputState = &vertex;
    p.pInputAssemblyState = &assembly;
    p.pViewportState = &viewport;
    p.pRasterizationState = &raster;
    p.pMultisampleState = &ms;
    p.pColorBlendState = &colors;
    p.pDynamicState = &dynamic;
    p.layout = layout;
    p.renderPass = pass;
    // 0 = full shader, 1 = ordinary sprite, 2 = SSAA resolve.
    const VkSpecializationMapEntry entries[] = {{0, 0, sizeof(U)}, {1, sizeof(U), sizeof(U)}};
    U constants[] = {0, grid};
    const VkSpecializationInfo spec{2, entries, sizeof(constants), constants};
    stage[1].pSpecializationInfo = &spec;
    for (U k = 0; k < 8; k++) {
      U i = k % 4;
      constants[0] = k / 4;
      blend.srcColorBlendFactor = i == 2 ? VK_BLEND_FACTOR_DST_COLOR : VK_BLEND_FACTOR_ONE;
      blend.dstColorBlendFactor = i == 1   ? VK_BLEND_FACTOR_ONE
                                  : i == 3 ? VK_BLEND_FACTOR_ONE_MINUS_SRC_COLOR
                                           : VK_BLEND_FACTOR_ONE_MINUS_SRC_ALPHA;
      p.renderPass = pass;
      ms.rasterizationSamples = VK_SAMPLE_COUNT_1_BIT;
      VK_OK(vkCreateGraphicsPipelines(device, VK_NULL_HANDLE, 1, &p, nullptr, &pipelines[k]));
      if (msPass) {
        p.renderPass = msPass;
        ms.rasterizationSamples = VkSampleCountFlagBits(samples);
        VK_OK(vkCreateGraphicsPipelines(device, VK_NULL_HANDLE, 1, &p, nullptr, &msPipelines[k]));
      }
    }
    // Raw copy into a writable RGBA8 target. Sampling applies the image
    // swizzle and expands one-pixel solid textures without a GPU readback.
    p.renderPass = pass;
    ms.rasterizationSamples = VK_SAMPLE_COUNT_1_BIT;
    blend.blendEnable = VK_FALSE;
    constants[0] = 1;
    VK_OK(vkCreateGraphicsPipelines(device, VK_NULL_HANDLE, 1, &p, nullptr, &pipelines[9]));
    if (grid > 1) {
      constants[0] = 2;
      VK_OK(vkCreateGraphicsPipelines(device, VK_NULL_HANDLE, 1, &p, nullptr, &pipelines[8]));
    }
  }

  vector<weak_ptr<Block>> blocks;
  bool dirty = true, screen = false;
  uint64_t frames = 0, draws = 0, quads = 0, uploads = 0, unchanged = 0, textureBytes = 0, partials = 0,
           submissions = 0, compactBytes = 0;
  double submitMs = 0;
  void bind(Texture &t) {
    VkMemoryRequirements req;
    vkGetImageMemoryRequirements(device, t.image, &req);
    const U type = memoryType(req.memoryTypeBits, VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT);
    VkDeviceSize stride = req.alignment;
    while (stride < req.size)
      stride *= 2;
    if (stride > 2 * 1024 * 1024)
      stride = req.size;
    for (auto i = blocks.begin(); i != blocks.end();) {
      auto block = i->lock();
      if (!block) {
        i = blocks.erase(i);
        continue;
      }
      ++i;
      if (block->stride != stride || block->type != type)
        continue;
      auto &live = block->live;
      const auto freeSlot = find(live.begin(), live.end(), false);
      if (freeSlot == live.end())
        continue;
      t.slot = U(freeSlot - live.begin());
      t.block = block;
      break;
    }
    if (!t.block) {
      auto b = make_shared<Block>();
      b->device = device;
      b->type = type;
      b->stride = stride;
      b->live.resize(clamp<VkDeviceSize>((4 * 1024 * 1024) / stride, 1, 256));
      VkMemoryAllocateInfo ai{VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO};
      ai.allocationSize = stride * b->live.size();
      ai.memoryTypeIndex = type;
      VK_OK(vkAllocateMemory(device, &ai, nullptr, &b->memory));
      t.block = b;
      blocks.emplace_back(b);
    }
    t.block->live[t.slot] = true;
    VK_OK(vkBindImageMemory(device, t.image, t.block->memory, stride * t.slot));
  }
  Slice reserve(VkDeviceSize n, VkDeviceSize align = 16) {
    begin();
    for (auto &a : slot.arenas) {
      const auto offset = (a->used + align - 1) & ~(align - 1);
      if (offset + n > a->capacity)
        continue;
      a->used = offset + n;
      return {a->buffer, offset, a->ptr + offset};
    }
    auto a = make_unique<Storage>();
    a->device = device;
    a->capacity = max<VkDeviceSize>(n, 1024 * 1024);
    VkBufferCreateInfo info{VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO};
    info.size = a->capacity;
    info.usage = VK_BUFFER_USAGE_TRANSFER_SRC_BIT | VK_BUFFER_USAGE_TRANSFER_DST_BIT |
                 VK_BUFFER_USAGE_VERTEX_BUFFER_BIT | VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT;
    VK_OK(vkCreateBuffer(device, &info, nullptr, &a->buffer));
    VkMemoryRequirements req;
    vkGetBufferMemoryRequirements(device, a->buffer, &req);
    VkMemoryAllocateInfo ai{VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO};
    ai.allocationSize = req.size;
    ai.memoryTypeIndex = memoryType(req.memoryTypeBits, VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT |
                                                            VK_MEMORY_PROPERTY_HOST_COHERENT_BIT);
    VK_OK(vkAllocateMemory(device, &ai, nullptr, &a->memory));
    VK_OK(vkBindBufferMemory(device, a->buffer, a->memory, 0));
    void *ptr = nullptr;
    VK_OK(vkMapMemory(device, a->memory, 0, VK_WHOLE_SIZE, 0, &ptr));
    a->ptr = static_cast<unsigned char *>(ptr);
    a->used = n;
    Slice result{a->buffer, 0, a->ptr};
    slot.arenas.push_back(move(a));
    return result;
  }
  void begin() {
    if (recording)
      return;
    recycle(slot, true);
    bound = VK_NULL_HANDLE;
    VkCommandBufferBeginInfo b{VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO};
    b.flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT;
    VK_OK(vkBeginCommandBuffer(slot.cb, &b));
    recording = true;
  }
  void transition(Texture &t, VkImageLayout next) {
    if (t.layout == next && next == VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL)
      return;
    begin();
    VkImageMemoryBarrier b{VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER};
    b.image = t.image;
    b.subresourceRange = whole;
    b.oldLayout = t.layout;
    b.newLayout = next;
    b.srcQueueFamilyIndex = b.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
    b.dstAccessMask = VK_ACCESS_MEMORY_READ_BIT | VK_ACCESS_MEMORY_WRITE_BIT;
    b.srcAccessMask = t.layout == VK_IMAGE_LAYOUT_UNDEFINED ? 0 : b.dstAccessMask;
    vkCmdPipelineBarrier(slot.cb, VK_PIPELINE_STAGE_ALL_COMMANDS_BIT, VK_PIPELINE_STAGE_ALL_COMMANDS_BIT, 0,
                         0, nullptr, 0, nullptr, 1, &b);
    t.layout = next;
  }
  Texture &create(U id, U w, U h, bool clear, bool compressed = false, rk::Channels channels = rk::RGBA,
                  bool solid = false) {
    ensure(w && h && max(w, h) <= (id == aaId ? maxSide : min(8192u, props.limits.maxImageDimension2D)),
           "Invalid Vulkan image size");
    erase(id);
    auto t = make_unique<Texture>();
    t->device = device;
    t->w = t->fullWidth = w;
    t->h = t->fullHeight = h;
    VkImageCreateInfo info{VK_STRUCTURE_TYPE_IMAGE_CREATE_INFO};
    info.imageType = VK_IMAGE_TYPE_2D;
    t->compressed = compressed;
    t->channels = channels;
    t->solid = solid;
    info.format = compressed                  ? bcFormat
                  : channels == rk::RGBA      ? rgba
                  : channels == rk::GrayAlpha ? VK_FORMAT_R8G8_UNORM
                                              : VK_FORMAT_R8_UNORM;
    info.extent = {solid ? 1u : w, solid ? 1u : h, 1};
    info.mipLevels = info.arrayLayers = 1;
    info.samples = id == aaId ? VkSampleCountFlagBits(samples) : VK_SAMPLE_COUNT_1_BIT;
    info.usage = t->packed() ? sourceUsage : usage;
    VK_OK(vkCreateImage(device, &info, nullptr, &t->image));
    bind(*t);
    VkImageViewCreateInfo vi{VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO};
    vi.image = t->image;
    vi.viewType = VK_IMAGE_VIEW_TYPE_2D;
    vi.format = info.format;
    vi.subresourceRange = whole;
    if (channels == rk::BlackAlpha)
      vi.components = {VK_COMPONENT_SWIZZLE_ZERO, VK_COMPONENT_SWIZZLE_ZERO, VK_COMPONENT_SWIZZLE_ZERO,
                       VK_COMPONENT_SWIZZLE_R};
    else if (channels != rk::RGBA)
      vi.components = {VK_COMPONENT_SWIZZLE_R, VK_COMPONENT_SWIZZLE_R, VK_COMPONENT_SWIZZLE_R,
                       channels == rk::GrayAlpha ? VK_COMPONENT_SWIZZLE_G : VK_COMPONENT_SWIZZLE_ONE};
    VK_OK(vkCreateImageView(device, &vi, nullptr, &t->view));
    textureBytes += t->bytes() * U(info.samples);
    if (compressed) {
      bc7BytesSaved += t->packedSavings();
      bc7Textures++;
    } else if (t->packed()) {
      storageSaved += t->packedSavings();
      compactTextures++;
    }
    auto &result = *t;
    images[id] = move(t);
    if (clear) {
      transition(result, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
      VkClearColorValue color{};
      color.float32[3] = id && id != aaId ? 0.f : 1.f;
      vkCmdClearColorImage(slot.cb, result.image, result.layout, &color, 1, &whole);
    }
    return result;
  }
  Texture &get(U id) {
    auto it = images.find(id);
    if (it == images.end())
      throw runtime_error("Unknown Vulkan texture " + to_string(id));
    return *it->second;
  }
  void copy(Texture &t, U x, U y, U w, U h, const void *pixels) {
    const auto bytes = VkDeviceSize(w) * h * t.stride();
    auto s = reserve(bytes);
    memcpy(s.ptr, pixels, bytes);
    transition(t, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
    VkBufferImageCopy c{};
    c.bufferOffset = s.offset;
    c.imageSubresource = baseLayer;
    c.imageOffset = {int(x), int(y), 0};
    c.imageExtent = {w, h, 1};
    vkCmdCopyBufferToImage(slot.cb, s.buffer, t.image, t.layout, 1, &c);
    transition(t, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    uploads++;
  }
  void flush() {
    if (!batch.count)
      return;
    const U index = batch.blend >= 4 ? batch.blend + 4 : batch.blend + (batch.simple ? 4 : 0);
    auto selected = (screen && msPass ? msPipelines : pipelines)[index];
    if (batch.simple && batch.blend < 4)
      spriteDraws++;
    if (bound != selected) {
      vkCmdBindPipeline(slot.cb, VK_PIPELINE_BIND_POINT_GRAPHICS, selected);
      bound = selected;
    }
    vkCmdBindDescriptorSets(slot.cb, VK_PIPELINE_BIND_POINT_GRAPHICS, layout, 0, 1, &batch.set, 0, nullptr);
    vkCmdBindVertexBuffers(slot.cb, 0, 1, &batch.buffer, &batch.offset);
    vkCmdDraw(slot.cb, 4, batch.count, 0, 0);
    draws++;
    batch = {};
  }
  void endPass() {
    if (!inPass)
      return;
    flush();
    vkCmdEndRenderPass(slot.cb);
    inPass = false;
    if (!screen) {
      transition(*dest, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
      return;
    }
    if (samples > 1) {
      auto &out = get(0);
      transition(*dest, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
      transition(out, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
      VkImageResolve copy{};
      copy.srcSubresource = copy.dstSubresource = baseLayer;
      copy.srcOffset = copy.dstOffset = {region.offset.x, region.offset.y, 0};
      copy.extent = {region.extent.width, region.extent.height, 1};
      vkCmdResolveImage(slot.cb, dest->image, dest->layout, out.image, out.layout, 1, &copy);
    } else if (grid > 1) {
      // Resolve just the changed rectangle into the retained 1:1 output.
      auto saved = region;
      auto *source = dest;
      transition(*source, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
      dest = &get(0);
      screen = false;
      region = {{saved.offset.x / int(grid), saved.offset.y / int(grid)},
                {saved.extent.width / grid, saved.extent.height / grid}};
      float quad[28] = {0, 0, 1, 0, 0, 1, 1, 1};
      quad[22] = float(grid);
      quad[23] = -3;
      U ids[4]{};
      float maps[64]{};
      draw(aaId, 4, false, 0, 0, ids, maps, quad);
      flush();
      vkCmdEndRenderPass(slot.cb);
      inPass = false;
      dest = source;
      screen = true;
      region = saved;
    }
  }
  // Readback is the only path that must see the data immediately. A full
  // ring waits only for its oldest entry. Submissions are queue-ordered and
  // transitions synchronize image reads and writes between command buffers.
  void recycle(Submission &s, bool wait, bool keepReadback = false) {
    if (!s.pending)
      return;
    auto status = vkGetFenceStatus(device, s.rendered);
    if (status == VK_NOT_READY) {
      if (!wait)
        return;
      fenceWaits++;
      VK_OK(vkWaitForFences(device, 1, &s.rendered, VK_TRUE, UINT64_MAX));
    } else
      VK_OK(status);
    s.pending = false;
    VK_OK(vkResetFences(device, 1, &s.rendered));
    VK_OK(vkResetCommandPool(device, s.commands, 0));
    if (s.sets)
      VK_OK(vkResetDescriptorPool(device, s.descriptors, 0));
    s.sets = 0;
    s.retired.clear();
    for (auto &a : s.arenas)
      a->used = 0;
    if (!keepReadback)
      trim(s);
  }
  void finish(Texture *output = nullptr) {
    endPass();
    if (recording) {
      VK_OK(vkEndCommandBuffer(slot.cb));
      VkSubmitInfo info{VK_STRUCTURE_TYPE_SUBMIT_INFO};
      info.commandBufferCount = 1;
      info.pCommandBuffers = &slot.cb;
      VK_OK(vkQueueSubmit(queue, 1, &info, slot.rendered));
      slot.pending = true;
      slot.retired.swap(retired);
      swap(slot, latest);
      ++submissions;
      ++epoch;
      recording = false;
      if (output)
        dirty = !window.show(output->image, output->w, output->h);
    } else if (!retired.empty()) {
      // A release-only packet has no fence. Its images can still be in use
      // by either in-flight buffer, so release them after the newest fence.
      if (latest.pending)
        for (auto &t : retired)
          latest.retired.push_back(move(t));
      retired.clear();
    }
  }
  void trim(Submission &s) {
    auto &arenas = s.arenas;
    VkDeviceSize kept = 0;
    arenas.erase(remove_if(arenas.begin(), arenas.end(),
                           [&](auto &a) {
                             if (kept + a->capacity > 4 * 1024 * 1024)
                               return true;
                             kept += a->capacity;
                             return false;
                           }),
                 arenas.end());
  }

  void beginPass() {
    if (inPass)
      return;
    ensure(dest, "Missing Vulkan render target");
    if (!dest->fb) {
      VkFramebufferCreateInfo fi{VK_STRUCTURE_TYPE_FRAMEBUFFER_CREATE_INFO};
      fi.renderPass = screen && msPass ? msPass : pass;
      fi.attachmentCount = 1;
      fi.pAttachments = &dest->view;
      fi.width = dest->w;
      fi.height = dest->h;
      fi.layers = 1;
      VK_OK(vkCreateFramebuffer(device, &fi, nullptr, &dest->fb));
    }
    transition(*dest, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
    VkRenderPassBeginInfo ri{VK_STRUCTURE_TYPE_RENDER_PASS_BEGIN_INFO};
    ri.framebuffer = dest->fb;
    ri.renderPass = screen && msPass ? msPass : pass;
    ri.renderArea = region;
    vkCmdBeginRenderPass(slot.cb, &ri, VK_SUBPASS_CONTENTS_INLINE);
    // Offset by whole texels. Shader clipping and mask transforms remain in
    // the original normalized coordinates, including for cropped portraits.
    VkViewport vp{
        -float(dest->left), -float(dest->top), float(dest->fullWidth), float(dest->fullHeight), 0, 1};
    vkCmdSetViewport(slot.cb, 0, 1, &vp);
    vkCmdSetScissor(slot.cb, 0, 1, &region);
    inPass = true;
    if (screen)
      dirty = true;
  }
  void configure(U src, U blend, bool linear, U light, U fog, const U *masks, const float *maps) {
    auto &d = batch;
    d.src = src;
    d.blend = blend;
    d.linear = linear;
    d.light = light;
    d.fog = fog;
    d.masked = bool(masks[0]);
    // A source-only descriptor can be reused across layers, blend modes
    // and dirty rectangles, but must never outlive the current pool epoch.
    Texture *reusable = nullptr;
    if (!d.masked && !light && !fog) {
      reusable = &get(src);
      ensure(reusable->layout == VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, "Texture is not readable");
      if (reusable->descriptorEpoch != epoch) {
        reusable->descriptorEpoch = epoch;
        reusable->cached[0] = reusable->cached[1] = VK_NULL_HANDLE;
      }
      if (auto cached = reusable->cached[linear]) {
        descriptorHits++;
        d.set = cached;
        return;
      }
    }
    VkDescriptorSetAllocateInfo alloc{VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO};
    alloc.descriptorPool = slot.descriptors;
    alloc.descriptorSetCount = 1;
    alloc.pSetLayouts = &setLayout;
    VK_OK(vkAllocateDescriptorSets(device, &alloc, &d.set));
    slot.sets++;
    if (reusable)
      reusable->cached[linear] = d.set;
    const U ids[] = {src, light, fog, masks[0], masks[1], masks[2], masks[3]};
    VkDescriptorImageInfo views[7]{};
    for (U i = 0; i < 7; i++) {
      auto &t = get(ids[i] ? ids[i] : fallbackId);
      ensure(t.layout == VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, "Texture is not readable");
      views[i] = {samplers[i || linear], t.view, t.layout};
    }
    auto m = reserve(256, alignment);
    memcpy(m.ptr, maps, 256);
    VkDescriptorBufferInfo uniform{m.buffer, m.offset, 256};
    VkWriteDescriptorSet writes[5]{};
    for (U i = 0; i < 5; i++) {
      auto &w = writes[i];
      w.sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET;
      w.dstSet = d.set;
      w.dstBinding = i;
      w.descriptorCount = i == 3 ? 4 : 1;
      if (i == 4) {
        w.descriptorType = VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER;
        w.pBufferInfo = &uniform;
      } else {
        w.descriptorType = VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER;
        w.pImageInfo = views + i;
      }
    }
    vkUpdateDescriptorSets(device, 5, writes, 0, nullptr);
  }

public:
  void init(uintptr_t parent, U w, U h, U n, U side, bool useBC7) {
    bc7 = useBC7;
    ensure(w && h && max(w, h) <= 8192, "Invalid Vulkan resolution");
    initDevice(parent, w, h);
    selectAA(w, h, n, side);
    initPass();
    initPipelines();
    create(0, w, h, true);
    if (grid > 1 || samples > 1)
      create(aaId, w * grid, h * grid, true);
    U pixel = 0;
    upload(fallbackId, 1, 1, &pixel);
    finish();
    uploads = 0;
  }
  ~Renderer() {
    if (device)
      vkDeviceWaitIdle(device);
    window.close();
    for (auto *s : {&slot, &latest}) {
      if (s->rendered)
        vkDestroyFence(device, s->rendered, nullptr);
      if (s->commands)
        vkDestroyCommandPool(device, s->commands, nullptr);
      if (s->descriptors)
        vkDestroyDescriptorPool(device, s->descriptors, nullptr);
      s->retired.clear();
      s->arenas.clear();
    }
    images.clear();
    retired.clear();
    for (auto p : msPipelines)
      if (p)
        vkDestroyPipeline(device, p, nullptr);
    if (msPass)
      vkDestroyRenderPass(device, msPass, nullptr);
    for (auto p : pipelines)
      if (p)
        vkDestroyPipeline(device, p, nullptr);
    for (auto s : shaders)
      if (s)
        vkDestroyShaderModule(device, s, nullptr);
    for (auto s : samplers)
      if (s)
        vkDestroySampler(device, s, nullptr);
    if (layout)
      vkDestroyPipelineLayout(device, layout, nullptr);
    if (setLayout)
      vkDestroyDescriptorSetLayout(device, setLayout, nullptr);
    if (pass)
      vkDestroyRenderPass(device, pass, nullptr);
    if (device)
      vkDestroyDevice(device, nullptr);
    if (instance)
      vkDestroyInstance(instance, nullptr);
  }
  void erase(U id) {
    auto i = images.find(id);
    if (i == images.end())
      return;
    ensure(dest != i->second.get(), "Deleting an active Vulkan target");
    flush();
    textureBytes -= i->second->bytes();
    compactBytes -= i->second->saved();
    if (i->second->compressed) {
      bc7BytesSaved -= i->second->packedSavings();
      bc7Textures--;
    } else if (i->second->packed()) {
      storageSaved -= i->second->packedSavings();
      compactTextures--;
    }
    retired.push_back(move(i->second));
    images.erase(i);
  }
  void upload(U id, U w, U h, const void *pixels, bool dynamic = false) {
    endPass();
    auto it = images.find(id);
    auto fits = [&](const VkImageFormatProperties &limits, U stride) {
      return w <= limits.maxExtent.width && h <= limits.maxExtent.height &&
             uint64_t(w) * h * stride <= limits.maxResourceSize;
    };
    auto packed = rk::packUpload(pixels, size_t(w) * h);
    bool compress = false;
    if (packed.channels != rk::RGBA) {
      bool pair = packed.channels == rk::GrayAlpha;
      if (!fits(pair ? pairLimits : grayLimits, pair ? 2 : 1))
        packed = {};
    } else if (!packed.solid && bc7 && !dynamic && fits(bcLimits, 1)) {
      compress = rkbc7::encode(w, h, pixels, packed.data);
      if (compress)
        ensure(packed.data.size() == size_t(w) * h, "Invalid BC7 payload");
    }
    const bool reuse = it != images.end() && !it->second->atlas && !it->second->saved() &&
                       it->second->w == w && it->second->h == h && it->second->compressed == compress &&
                       it->second->channels == packed.channels && it->second->solid == packed.solid;
    auto &t = reuse ? *it->second : create(id, w, h, false, compress, packed.channels, packed.solid);
    copy(t, 0, 0, t.solid ? 1u : w, t.solid ? 1u : h,
         compress || packed.channels != rk::RGBA ? packed.data.data() : pixels);
  }
  void page(U id, U x, U y, U w, U h, const void *pixels) {
    endPass();
    if (!images.count(id))
      create(id, 1024, 1024, true).atlas = true;
    auto &t = get(id);
    ensure(t.atlas, "Invalid Vulkan atlas upload");
    copy(t, x, y, w, h, pixels);
  }
  void target(U id, U w, U h, U clear, const float *rect, U x, U y, U cw, U ch) {
    endPass();
    dest = nullptr;
    screen = id == 0;
    if (id && (!images.count(id) || get(id).w != cw || get(id).h != ch))
      create(id, cw, ch, true);
    if (id && get(id).packed()) {
      if (clear)
        create(id, cw, ch, false);
      else {
        // Sample at exact texel centers without blending, tint or alpha
        // conversion. Preserve the source until its submission is complete.
        constexpr U promotedId = 0xfffffffdu;
        dest = &create(promotedId, cw, ch, false);
        region = {{0, 0}, {cw, ch}};
        float quad[28] = {0, 0, 1, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 1, 1};
        U ids[4]{};
        float maps[64]{};
        draw(id, 5, false, 0, 0, ids, maps, quad);
        endPass();
        dest = nullptr;
        erase(id);
        auto promoted = images.extract(promotedId);
        promoted.key() = id;
        images.insert(move(promoted));
      }
    }
    dest = &get(screen && (grid > 1 || samples > 1) ? aaId : id);
    ensure(!dest->atlas, "Cannot render into an atlas");
    if (id) {
      compactBytes -= dest->saved();
      dest->left = x;
      dest->top = y;
      dest->fullWidth = w;
      dest->fullHeight = h;
      compactBytes += dest->saved();
    }
    region = {{0, 0}, {dest->w, dest->h}};
    if (rect) {
      ensure(rect[2] <= get(0).w && rect[3] <= get(0).h, "Dirty region outside Vulkan screen");
      region = {{int(rect[0] * grid), int(rect[1] * grid)},
                {U(rect[2] - rect[0]) * grid, U(rect[3] - rect[1]) * grid}};
      partials++;
    }
    if (clear) {
      beginPass();
      VkClearAttachment a{};
      a.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
      a.clearValue.color.float32[3] = id ? 0.f : 1.f;
      VkClearRect r{region, 0, 1};
      vkCmdClearAttachments(slot.cb, 1, &a, 1, &r);
    } else if (id && !dest->fb)
      transition(*dest, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
  }
  void remap(float *v, const Texture &t) {
    // Only the tagged, flat portrait may have its geometry reduced. Other
    // consumers (e.g. warped meshes) need the original vertex positions.
    if (screen && v[23] < 0 && v[0] != v[2] && v[1] != v[5] && v[8] == 0 && v[9] == 0 && v[10] == 1 &&
        v[11] == 1) {
      float dx = (v[2] - v[0]) / t.fullWidth, dy = (v[5] - v[1]) / t.fullHeight;
      v[0] = v[4] = v[0] + t.left * dx;
      v[1] = v[3] = v[1] + t.top * dy;
      v[2] = v[6] = v[0] + t.w * dx;
      v[5] = v[7] = v[1] + t.h * dy;
    } else {
      for (int i : {8, 10})
        v[i] = (v[i] * t.fullWidth - t.left) / t.w;
      for (int i : {9, 11})
        v[i] = (v[i] * t.fullHeight - t.top) / t.h;
    }
  }
  void draw(U src, U blend, bool linear, U light, U fog, const U *masks, const float *maps, const float *v) {
    if (batch.count && (batch.masked || masks[0] || batch.src != src || batch.blend != blend ||
                        batch.linear != linear || batch.light != light || batch.fog != fog))
      flush();
    if (!batch.count && slot.sets == setLimit)
      finish();
    beginPass();
    // Consecutive quads with identical texture state share a descriptor set
    // and draw. Never sort across layers, masks or scissor changes.
    constexpr VkDeviceSize bytes = 28 * sizeof(float);
    if (!batch.count)
      configure(src, blend, linear, light, fog, masks, maps);
    batch.simple = batch.simple && !masks[0] && !light && !fog && v[16] == 0 && v[17] == 0 && v[18] == 1 &&
                   v[19] == 1 && !v[21] && v[22] == 1 && !v[24] && v[25] == 1 && v[26] == 1 && v[27] == 1;
    auto s = reserve(bytes);
    if (batch.count && (s.buffer != batch.buffer || s.offset != batch.offset + bytes * batch.count)) {
      auto previous = batch;
      flush();
      batch = previous;
      batch.count = 0;
    }
    if (!batch.count) {
      batch.buffer = s.buffer;
      batch.offset = s.offset;
    }
    memcpy(s.ptr, v, bytes);
    if (compactBytes) {
      auto &t = get(src);
      if (t.saved())
        remap(reinterpret_cast<float *>(s.ptr), t);
    }
    batch.count++;
    quads++;
  }
  void present(bool force) {
    endPass();
    if (!dirty && !force) {
      unchanged++;
      return;
    }
    auto &t = get(0);
    if (graphical)
      transition(t, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
    dirty = false;
    finish(graphical ? &t : nullptr);
    if (!dirty)
      frames++;
  }
  void packet(const float *p, size_t words) {
    auto start = chrono::steady_clock::now();
    decode(*this, p, words);
    finish();
    dest = nullptr;
    submitMs += chrono::duration<double, milli>(chrono::steady_clock::now() - start).count();
  }
  void bounds(const int32_t *p, size_t n) {
    if (graphical)
      window.bounds(p, n);
    dirty = true;
  }
  void refresh() { dirty = true; }
  napi_value snapshot(napi_env env) {
    auto &t = get(0);
    transition(t, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
    const auto bytes = t.bytes();
    auto s = reserve(bytes);
    VkBufferImageCopy c{};
    c.bufferOffset = s.offset;
    c.imageExtent = {t.w, t.h, 1};
    c.imageSubresource = baseLayer;
    vkCmdCopyImageToBuffer(slot.cb, t.image, t.layout, s.buffer, 1, &c);
    finish();
    recycle(latest, true, true);
    napi_value result;
    ensure(napi_create_buffer_copy(env, bytes, s.ptr, nullptr, &result) == napi_ok,
           "Cannot read Vulkan frame");
    trim(latest);
    return result;
  }
  U pending() {
    recycle(slot, false);
    recycle(latest, false);
    return U(slot.pending) + U(latest.pending);
  }
  napi_value stats(napi_env env) {
    napi_value out;
    napi_create_object(env, &out);
    auto stat = [&](const char *name, auto value) {
      napi_value v;
      napi_create_double(env, double(value), &v);
      napi_set_named_property(env, out, name, v);
    };
    stat("frames", frames);
    stat("draws", draws);
    stat("quads", quads);
    stat("pending", pending());
    stat("descriptorHits", descriptorHits);
    stat("fenceWaits", fenceWaits);
    stat("spriteDraws", spriteDraws);
    stat("samples", samples);
    stat("grid", grid);
    stat("requestedSamples", requested);
    stat("effectiveSamples", samples * grid * grid);
    stat("msaaMask", msaaMask);
    stat("aaBytes", double(aaBytes));
    stat("maxSide", maxSide);
    stat("portraitAA", 0);
    stat("unchanged", unchanged);
    stat("textureBytes", textureBytes);
    stat("uploads", uploads);
    stat("bc7", bc7);
    stat("bc7Supported", bc7Supported);
    stat("bc7BytesSaved", bc7BytesSaved);
    stat("bc7Textures", bc7Textures);
    stat("storageSaved", storageSaved);
    stat("compactTextures", compactTextures);
    stat("submitMs", submitMs);
    stat("dirtyRects", partials);
    stat("submissions", submissions);
    stat("compactBytes", compactBytes);
    VkDeviceSize allocated = 0, staging = 0;
    for (auto &i : blocks)
      if (auto b = i.lock())
        allocated += b->live.size() * b->stride;
    for (auto *s : {&slot, &latest})
      for (auto &a : s->arenas)
        staging += a->capacity;
    stat("imageMemory", allocated);
    stat("stagingMemory", staging);
    napi_value name;
    napi_create_string_utf8(env, "vulkan", NAPI_AUTO_LENGTH, &name);
    napi_set_named_property(env, out, "backend", name);
    napi_create_string_utf8(env, props.deviceName, NAPI_AUTO_LENGTH, &name);
    napi_set_named_property(env, out, "adapter", name);
    return out;
  }
};

using Engine = unique_ptr<Renderer>;
napi_value dispatch(napi_env env, napi_callback_info info) {
  Engine *state = nullptr;
  try {
    size_t n = 2, len = 0;
    void *data = nullptr;
    void *user = nullptr;
    napi_value args[2], result;
    U op = 0;
    ensure(napi_get_cb_info(env, info, &n, args, nullptr, &user) == napi_ok && n &&
               napi_get_value_uint32(env, args[0], &op) == napi_ok,
           "Invalid Vulkan call");
    state = static_cast<Engine *>(user);
    auto &e = *state;
    if (n > 1)
      ensure(napi_get_buffer_info(env, args[1], &data, &len) == napi_ok, "Invalid Vulkan buffer");
    if (op == 6) {
      e.reset();
      napi_get_undefined(env, &result);
      return result;
    }
    if (op == 0) {
      ensure(!e && (len == 16 || len == 24 || len == 32 || len == 36), "Invalid Vulkan initialization");
      U init[9]{};
      memcpy(init, data, len);
      U nSamples = init[4] ? init[4] : 1, side = len >= 32 ? init[7] : 1;
      uintptr_t parent = init[0];
#ifdef _WIN32
      parent |= uintptr_t(init[1]) << 32;
#else
      ensure(!init[1], "Invalid XID");
#endif
      ensure(!init[5] && !init[6] && init[8] <= 1 && nSamples <= 64 &&
                 !(nSamples & (nSamples - 1)) && side >= 1 && side <= 32 && (side == 1 || nSamples == 1),
             "Unsupported Vulkan AA");
      e = make_unique<Renderer>();
      e->init(parent, init[2], init[3], nSamples, side, init[8] != 0);
    }
    ensure(bool(e), "Vulkan renderer has not started");
    switch (op) {
    case 0:
    case 3:
    case 5:
      break;
    case 1: {
      ensure(len && len % 4 == 0 && len <= 128 * 1024 * 1024, "Invalid Vulkan packet size");
      if (uintptr_t(data) % alignof(float)) {
        vector<float> values(len / 4);
        memcpy(values.data(), data, len);
        e->packet(values.data(), values.size());
      } else
        e->packet(static_cast<float *>(data), len / 4);
      break;
    }
    case 2: {
      ensure(len >= 16 && len % 16 == 0 && len <= 16384, "Invalid Vulkan bounds");
      vector<int32_t> bounds(len / 4);
      memcpy(bounds.data(), data, len);
      e->bounds(bounds.data(), bounds.size());
      break;
    }
    case 4:
      return e->snapshot(env);
    case 7:
      e->refresh();
      break;
    case 8:
      napi_create_uint32(env, e->pending(), &result);
      return result;
    default:
      throw runtime_error("Unknown Vulkan operation");
    }
    return e->stats(env);
  } catch (const exception &ex) {
    if (state)
      state->reset();
    napi_throw_error(env, nullptr, ex.what());
    return nullptr;
  }
}
napi_value init(napi_env env, napi_value) {
  auto state = make_unique<Engine>();
  napi_value fn;
  if (napi_create_function(env, "dispatch", NAPI_AUTO_LENGTH, dispatch, state.get(), &fn) != napi_ok ||
      napi_add_env_cleanup_hook(
          env, [](void *p) { delete static_cast<Engine *>(p); }, state.get()) != napi_ok) {
    napi_throw_error(env, nullptr, "Cannot initialize Vulkan module");
    return nullptr;
  }
  state.release();
  return fn;
}
} // namespace
NAPI_MODULE(kdvk, init)
